use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Multipart, Path as AxumPath, State};
use axum::http::{header, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use qrcode::render::svg;
use qrcode::QrCode;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio_util::io::ReaderStream;
use tower_http::cors::CorsLayer;

use crate::library::LibraryStore;
use crate::models::{LanPullProgress, LanPullResult, SyncManifest, SyncStatus, TrackSyncPatch};

pub type SyncEventCallback = Arc<dyn Fn() + Send + Sync>;
pub type SyncProgressCallback = Arc<dyn Fn(LanPullProgress) + Send + Sync>;

struct SyncAppState {
    library: Arc<LibraryStore>,
    device_name: String,
    transferred: Arc<AtomicU32>,
    on_library_changed: SyncEventCallback,
}

pub struct LanSyncHandle {
    shutdown: Option<oneshot::Sender<()>>,
    pub url: String,
    pub qr_svg: String,
    pub port: u16,
    pub device_name: String,
    pub transferred: Arc<AtomicU32>,
}

impl LanSyncHandle {
    pub fn status(&self) -> SyncStatus {
        SyncStatus {
            running: self.shutdown.is_some(),
            url: self.url.clone(),
            qr_svg: self.qr_svg.clone(),
            port: self.port,
            device_name: self.device_name.clone(),
            transferred_count: self.transferred.load(Ordering::Relaxed),
        }
    }

    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
    }
}

/// Starts the zero-cloud LAN Sync HTTP server (protocol v1 + mobile gallery web receiver).
pub async fn start_lan_sync_server(
    library: Arc<LibraryStore>,
    device_name: String,
    on_library_changed: SyncEventCallback,
) -> Result<LanSyncHandle, String> {
    let mut listener_opt = None;
    let mut bound_port = 18920u16;
    for port in 18920..18940 {
        let addr = SocketAddr::from(([0, 0, 0, 0], port));
        if let Ok(l) = TcpListener::bind(addr).await {
            bound_port = port;
            listener_opt = Some(l);
            break;
        }
    }
    let listener = listener_opt.ok_or_else(|| "无法绑定局域网同步端口 18920-18939".to_string())?;

    let ip = detect_lan_ip();
    let url = format!("http://{}:{}", ip, bound_port);

    let qr_svg = QrCode::new(url.as_bytes())
        .map(|code| {
            code.render::<svg::Color>()
                .min_dimensions(220, 220)
                .dark_color(svg::Color("#ECE9E2"))
                .light_color(svg::Color("transparent"))
                .quiet_zone(true)
                .build()
        })
        .unwrap_or_default();

    let transferred = Arc::new(AtomicU32::new(0));
    let state = Arc::new(SyncAppState {
        library,
        device_name: device_name.clone(),
        transferred: transferred.clone(),
        on_library_changed,
    });

    let router = Router::new()
        .route("/", get(mobile_web_ui))
        .route("/api/manifest", get(get_manifest))
        .route("/api/sync/metadata", post(post_sync_metadata))
        .route("/api/tracks/{id}/audio", get(stream_track_audio))
        .route("/api/tracks/{id}/cover", get(serve_track_cover))
        .route("/api/tracks/upload", post(upload_track_from_mobile))
        .layer(DefaultBodyLimit::max(256 * 1024 * 1024))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async {
            let _ = rx.await;
        });
        let _ = server.await;
    });

    Ok(LanSyncHandle {
        shutdown: Some(tx),
        url,
        qr_svg,
        port: bound_port,
        device_name,
        transferred,
    })
}

async fn get_manifest(State(state): State<Arc<SyncAppState>>) -> Json<SyncManifest> {
    let snap = state.library.snapshot();
    Json(SyncManifest {
        protocol_version: 1,
        device_name: state.device_name.clone(),
        tracks: snap.tracks,
        playlists: snap.playlists,
    })
}

async fn post_sync_metadata(
    State(state): State<Arc<SyncAppState>>,
    Json(patches): Json<Vec<TrackSyncPatch>>,
) -> Json<SyncManifest> {
    let applied = state.library.merge_sync_patches(&patches);
    if applied > 0 {
        state.transferred.fetch_add(applied as u32, Ordering::Relaxed);
        (state.on_library_changed)();
    }
    let snap = state.library.snapshot();
    Json(SyncManifest {
        protocol_version: 1,
        device_name: state.device_name.clone(),
        tracks: snap.tracks,
        playlists: snap.playlists,
    })
}

async fn stream_track_audio(
    State(state): State<Arc<SyncAppState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let Some(track) = state.library.get_track(&id) else {
        return (StatusCode::NOT_FOUND, "Track not found").into_response();
    };
    let path = PathBuf::from(&track.file_path);
    let Ok(file) = tokio::fs::File::open(&path).await else {
        return (StatusCode::NOT_FOUND, "Audio file missing").into_response();
    };

    let file_len = file.metadata().await.ok().map(|m| m.len());
    state.transferred.fetch_add(1, Ordering::Relaxed);
    let stream = ReaderStream::new(file);
    let body = Body::from_stream(stream);
    let mime = match track.format.to_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "ogg" | "opus" => "audio/ogg",
        "m4a" | "aac" => "audio/mp4",
        _ => "application/octet-stream",
    };

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(
            header::CONTENT_DISPOSITION,
            format!("inline; filename=\"{}\"", track.file_name.replace('"', "")),
        );
    if let Some(len) = file_len {
        builder = builder.header(header::CONTENT_LENGTH, len.to_string());
    }
    builder
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn serve_track_cover(
    State(state): State<Arc<SyncAppState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let cover_path = state.library.cover_path(&id);
    match tokio::fs::read(&cover_path).await {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "image/jpeg")
            .body(Body::from(bytes))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn upload_track_from_mobile(
    State(state): State<Arc<SyncAppState>>,
    mut multipart: Multipart,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let mut saved_paths = Vec::new();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?
    {
        let raw_name = field
            .file_name()
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("mobile_{}.mp3", uuid::Uuid::new_v4()));
        let safe_name: String = raw_name
            .chars()
            .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
            .collect();
        let dest = unique_sync_dest(
            &state.library.synced_audio_dir(),
            &safe_name,
            "mp3",
            &uuid::Uuid::new_v4().to_string(),
        );
        let bytes = field
            .bytes()
            .await
            .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
        tokio::fs::write(&dest, &bytes)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        saved_paths.push(dest);
    }

    let library = state.library.clone();
    let paths_clone = saved_paths.clone();
    let imported = tokio::task::spawn_blocking(move || library.import_paths(&paths_clone))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if !imported.is_empty() {
        state
            .transferred
            .fetch_add(imported.len() as u32, Ordering::Relaxed);
        (state.on_library_changed)();
    }

    Ok(Json(serde_json::json!({
        "imported": imported.len(),
        "tracks": imported
    })))
}

async fn mobile_web_ui() -> Html<&'static str> {
    Html(MOBILE_RECEIVER_HTML)
}

fn detect_lan_ip() -> String {
    if let Ok(ip) = local_ip_address::local_ip() {
        if !ip.is_loopback() {
            return ip.to_string();
        }
    }
    // Android-safe fallback: probe routing table via non-sending UDP connect
    if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                if !addr.ip().is_loopback() {
                    return addr.ip().to_string();
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn normalize_audio_ext(raw_ext: &str) -> &'static str {
    match raw_ext.trim().trim_start_matches('.').to_lowercase().as_str() {
        "flac" => "flac",
        "wav" => "wav",
        "m4a" => "m4a",
        "aac" => "aac",
        "ogg" => "ogg",
        "opus" => "opus",
        _ => "mp3",
    }
}

/// Builds a collision-free destination path inside `dir` while ALWAYS preserving a valid audio extension
/// so `library.import_paths` never skips or overwrites distinct tracks sharing a base filename.
fn unique_sync_dest(dir: &std::path::Path, raw_name: &str, fallback_fmt: &str, remote_id: &str) -> PathBuf {
    let cleaned: String = raw_name
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let trimmed = cleaned.trim();
    let (stem, ext) = if let Some(dot) = trimmed.rfind('.') {
        let s = trimmed[..dot].trim();
        let e = trimmed[dot + 1..].trim();
        let valid_ext = matches!(
            e.to_lowercase().as_str(),
            "mp3" | "flac" | "wav" | "m4a" | "aac" | "ogg" | "opus"
        );
        if valid_ext && !s.is_empty() {
            (s.to_string(), e.to_lowercase())
        } else {
            (
                if trimmed.is_empty() {
                    format!("sync_{}", &remote_id.chars().take(8).collect::<String>())
                } else {
                    trimmed.to_string()
                },
                normalize_audio_ext(fallback_fmt).to_string(),
            )
        }
    } else {
        (
            if trimmed.is_empty() {
                format!("sync_{}", &remote_id.chars().take(8).collect::<String>())
            } else {
                trimmed.to_string()
            },
            normalize_audio_ext(fallback_fmt).to_string(),
        )
    };

    let candidate = dir.join(format!("{}.{}", stem, ext));
    if !candidate.exists() {
        return candidate;
    }
    let short_id: String = remote_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let tagged = dir.join(format!("{}_{}.{}", stem, short_id, ext));
    if !tagged.exists() {
        return tagged;
    }
    dir.join(format!(
        "{}_{}.{}",
        stem,
        &uuid::Uuid::new_v4().to_string()[..8],
        ext
    ))
}

async fn download_audio_streaming_with_retry(
    client: &reqwest::Client,
    url: &str,
    dest: &std::path::Path,
) -> Result<u64, String> {
    let part_path = dest.with_extension(format!(
        "{}.part",
        dest.extension().and_then(|e| e.to_str()).unwrap_or("tmp")
    ));
    let mut last_err = String::new();

    for attempt in 0..3u32 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(450 * attempt as u64)).await;
        }
        let _ = tokio::fs::remove_file(&part_path).await;

        let resp_res = client.get(url).send().await;
        let mut resp = match resp_res {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_err = format!("HTTP {}", r.status());
                continue;
            }
            Err(e) => {
                last_err = format!("连接中断: {}", e);
                continue;
            }
        };

        let expected_len = resp.content_length();
        let mut file = match tokio::fs::File::create(&part_path).await {
            Ok(f) => f,
            Err(e) => {
                last_err = format!("创建本地文件失败: {}", e);
                continue;
            }
        };

        let mut written: u64 = 0;
        let mut chunk_ok = true;
        loop {
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    if let Err(e) = file.write_all(&chunk).await {
                        last_err = format!("写入存储失败: {}", e);
                        chunk_ok = false;
                        break;
                    }
                    written += chunk.len() as u64;
                }
                Ok(None) => break,
                Err(e) => {
                    last_err = format!("传输中断: {}", e);
                    chunk_ok = false;
                    break;
                }
            }
        }

        if !chunk_ok {
            let _ = tokio::fs::remove_file(&part_path).await;
            continue;
        }
        if let Err(e) = file.flush().await {
            last_err = format!("落盘失败: {}", e);
            let _ = tokio::fs::remove_file(&part_path).await;
            continue;
        }
        drop(file);

        if written == 0 {
            last_err = "空音频文件".to_string();
            let _ = tokio::fs::remove_file(&part_path).await;
            continue;
        }
        if let Some(exp) = expected_len {
            if exp > 0 && written < exp {
                last_err = format!("文件传输不完整 ({}/{})", written, exp);
                let _ = tokio::fs::remove_file(&part_path).await;
                continue;
            }
        }

        if let Err(e) = tokio::fs::rename(&part_path, dest).await {
            // Fallback copy+remove across storage mounts if needed
            if tokio::fs::copy(&part_path, dest).await.is_ok() {
                let _ = tokio::fs::remove_file(&part_path).await;
            } else {
                last_err = format!("保存文件失败: {}", e);
                let _ = tokio::fs::remove_file(&part_path).await;
                continue;
            }
        }
        return Ok(written);
    }

    Err(last_err)
}

/// Pulls missing tracks, covers, lyrics, and palette overrides from another 乐棱 LAN Sync host
/// (e.g. Android pulling from Windows desktop over the same Wi-Fi).
/// Streams files directly to disk with automatic retries, byte-completeness checks, collision-safe naming,
/// and real-time progress reporting so zero tracks vanish silently.
pub async fn pull_from_lan_peer(
    library: Arc<LibraryStore>,
    raw_url: &str,
    on_progress: Option<SyncProgressCallback>,
) -> Result<LanPullResult, String> {
    let trimmed = raw_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("请输入电脑端局域网地址或扫描二维码".to_string());
    }
    let base = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{}", trimmed)
    };

    // Use generous per-chunk read_timeout rather than a short global timeout so large FLAC/WAV files never abort!
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(8))
        .read_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化同步客户端失败：{}", e))?;

    let manifest_url = format!("{}/api/manifest", base);
    let manifest: SyncManifest = client
        .get(&manifest_url)
        .send()
        .await
        .map_err(|e| format!("无法连接到 {}（请确认处于同一 Wi-Fi 且电脑已开启互传）：{}", base, e))?
        .error_for_status()
        .map_err(|e| format!("同步主机返回错误：{}", e))?
        .json()
        .await
        .map_err(|e| format!("解析同步清单失败：{}", e))?;

    let local_snap = library.snapshot();
    // Deduplicate accurately using (normalized title, artist, 2s duration bucket) AND (filename, 2s duration bucket)
    // so distinct tracks with missing/generic tags or same filename in different folders are NEVER falsely dropped!
    let mut existing_sig: std::collections::HashSet<String> = local_snap
        .tracks
        .iter()
        .map(|t| {
            format!(
                "{}::{}::{}",
                t.title.trim().to_lowercase(),
                t.artist.trim().to_lowercase(),
                t.duration_ms / 2500
            )
        })
        .collect();
    let mut existing_file_sig: std::collections::HashSet<String> = local_snap
        .tracks
        .iter()
        .map(|t| format!("{}::{}", t.file_name.trim().to_lowercase(), t.duration_ms / 2500))
        .collect();

    let total_remote = manifest.tracks.len() as u32;
    let mut imported_count = 0u32;
    let mut skipped_count = 0u32;
    let mut failed_count = 0u32;
    let mut failed_titles: Vec<String> = Vec::new();
    let sync_dir = library.synced_audio_dir();

    for (idx, remote) in manifest.tracks.into_iter().enumerate() {
        let sig = format!(
            "{}::{}::{}",
            remote.title.trim().to_lowercase(),
            remote.artist.trim().to_lowercase(),
            remote.duration_ms / 2500
        );
        let file_sig = format!(
            "{}::{}",
            remote.file_name.trim().to_lowercase(),
            remote.duration_ms / 2500
        );

        if let Some(cb) = &on_progress {
            cb(LanPullProgress {
                current: (idx + 1) as u32,
                total: total_remote,
                imported: imported_count,
                skipped: skipped_count,
                failed: failed_count,
                current_title: remote.title.clone(),
            });
        }

        if existing_sig.contains(&sig) || existing_file_sig.contains(&file_sig) {
            skipped_count += 1;
            continue;
        }

        let audio_url = format!("{}/api/tracks/{}/audio", base, remote.id);
        let dest = unique_sync_dest(&sync_dir, &remote.file_name, &remote.format, &remote.id);

        if let Err(err) = download_audio_streaming_with_retry(&client, &audio_url, &dest).await {
            tracing::warn!("LAN sync failed for '{}': {}", remote.title, err);
            failed_count += 1;
            failed_titles.push(remote.title);
            continue;
        }

        let lib_clone = library.clone();
        let dest_clone = dest.clone();
        let added = tokio::task::spawn_blocking(move || lib_clone.import_paths(&[dest_clone]))
            .await
            .unwrap_or_default();

        if let Some(new_track) = added.first() {
            imported_count += 1;
            existing_sig.insert(sig);
            existing_file_sig.insert(file_sig);

            // Preserve curated title/artist/album from peer if local file tags were missing
            if (new_track.artist == "未知艺术家" && remote.artist != "未知艺术家")
                || (new_track.title != remote.title && !remote.title.trim().is_empty())
            {
                let _ = library.update_track_info(
                    &new_track.id,
                    Some(remote.title.clone()),
                    Some(remote.artist.clone()),
                    Some(remote.album.clone()),
                );
            }

            if new_track.lyrics.is_empty() && !remote.lyrics.is_empty() {
                let _ = library.set_track_lyrics(&new_track.id, remote.lyrics);
                if remote.lyric_offset_ms != 0 {
                    let _ = library.set_track_lyric_offset(&new_track.id, remote.lyric_offset_ms);
                }
            }
            if !new_track.has_cover && remote.has_cover {
                let cov_url = format!("{}/api/tracks/{}/cover", base, remote.id);
                if let Ok(cov_resp) = client.get(&cov_url).send().await {
                    if cov_resp.status().is_success() {
                        if let Ok(cov_bytes) = cov_resp.bytes().await {
                            let _ = library.apply_track_cover_bytes(&new_track.id, &cov_bytes);
                        }
                    }
                }
            }
            if remote.custom_mood.is_some() || remote.custom_palette.is_some() {
                let _ = library.set_track_palette_override(
                    &new_track.id,
                    remote.custom_mood,
                    remote.custom_palette,
                );
            }
            if remote.favorite && !new_track.favorite {
                let _ = library.toggle_favorite(&new_track.id);
            }
        } else {
            // File downloaded but Symphonia/lofty rejected or skipped it
            tracing::warn!("LAN sync downloaded '{}' but library import skipped it", remote.title);
            let _ = tokio::fs::remove_file(&dest).await;
            failed_count += 1;
            failed_titles.push(remote.title);
        }
    }

    // Also push local favorite / custom mood patches back to peer
    let patches: Vec<TrackSyncPatch> = local_snap
        .tracks
        .into_iter()
        .map(|t| TrackSyncPatch {
            id: t.id,
            favorite: t.favorite,
            custom_mood: t.custom_mood,
            custom_palette: t.custom_palette,
            updated_at: t.updated_at,
        })
        .collect();
    if !patches.is_empty() {
        let _ = client
            .post(format!("{}/api/sync/metadata", base))
            .json(&patches)
            .send()
            .await;
    }

    Ok(LanPullResult {
        total_remote,
        imported: imported_count,
        skipped: skipped_count,
        failed: failed_count,
        failed_titles,
    })
}

const MOBILE_RECEIVER_HTML: &str = r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<title>乐棱 — 局域网音频互传</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
         background: radial-gradient(circle at 20% 0%, #1d2238 0%, #090a0e 65%); color: #ece8df; min-height: 100vh; }
  .wrap { max-width: 680px; margin: 0 auto; padding: 28px 18px 80px; }
  .kicker { font-size: 11px; letter-spacing: 0.24em; text-transform: uppercase; color: rgba(236,232,223,.52); }
  h1 { font-family: Georgia, "Songti SC", serif; font-weight: 400; font-size: 28px; margin: 6px 0 4px; letter-spacing: .04em; }
  .sub { font-size: 13px; color: rgba(236,232,223,.62); margin-bottom: 24px; }
  .card { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.09); border-radius: 16px;
          padding: 16px; backdrop-filter: blur(18px); margin-bottom: 18px; }
  .upload-btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 999px;
                background: rgba(236,232,223,.12); border: 1px solid rgba(236,232,223,.22); color: #f6f3ec;
                font-size: 13px; cursor: pointer; }
  .track { display: flex; align-items: center; gap: 12px; padding: 12px 6px; border-bottom: 1px solid rgba(255,255,255,.06); }
  .track:last-child { border-bottom: none; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; background: #6b88c9; }
  .meta { flex: 1; min-width: 0; }
  .t { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .a { font-size: 12px; color: rgba(236,232,223,.52); margin-top: 2px; }
  .actions { display: flex; gap: 8px; }
  .btn { background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); color: #ece8df;
         border-radius: 999px; padding: 6px 12px; font-size: 12px; text-decoration: none; cursor: pointer; }
  .btn.fav { color: #f0c689; border-color: rgba(240,198,137,.45); }
  audio { width: 100%; margin-top: 10px; }
  #status { font-size: 12px; color: #9ec5e8; margin-top: 8px; min-height: 18px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="kicker">LAN SOUNDSCAPE SYNC · PROTOCOL V1</div>
  <h1>乐棱</h1>
  <div class="sub" id="device">正在连接桌面曲库中心...</div>

  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <div>
        <div style="font-size:14px;">从手机传歌到电脑</div>
        <div style="font-size:12px;color:rgba(236,232,223,.55);margin-top:2px;">支持 MP3 / FLAC / WAV / M4A，上传后自动完成声学配色分析</div>
      </div>
      <label class="upload-btn">选择音频上传
        <input id="uploader" type="file" accept="audio/*,.mp3,.flac,.wav,.m4a,.ogg" multiple hidden />
      </label>
    </div>
    <div id="status"></div>
  </div>

  <div class="card">
    <div class="kicker" style="margin-bottom:10px;">桌面曲库 · 试听 / 下载 / 双向收藏同步</div>
    <audio id="player" controls></audio>
    <div id="list" style="margin-top:12px;"></div>
  </div>
</div>
<script>
const moodColors = {
  nocturne:'#546EA3', amber:'#CE813E', velvet:'#BE6E84', solaris:'#8252EA',
  verdant:'#4C9484', vermilion:'#D14936', cobalt:'#326BC2', alabaster:'#EFE8DA'
};
let manifest = null;
async function load() {
  const res = await fetch('/api/manifest');
  manifest = await res.json();
  document.getElementById('device').textContent = `已连接：${manifest.device_name} · 共 ${manifest.tracks.length} 首曲目`;
  const list = document.getElementById('list');
  list.innerHTML = '';
  if (!manifest.tracks.length) {
    list.innerHTML = '<div style="padding:18px 0;color:rgba(236,232,223,.5);font-size:13px;">桌面曲库暂时为空，可先在上方上传 MP3 或在电脑端拖入音乐。</div>';
    return;
  }
  for (const t of manifest.tracks) {
    const mood = t.custom_mood || (t.acoustic && t.acoustic.mood_id) || 'nocturne';
    const row = document.createElement('div');
    row.className = 'track';
    row.innerHTML = `
      <span class="dot" style="background:${moodColors[mood] || '#6b88c9'}"></span>
      <div class="meta">
        <div class="t">${escapeHtml(t.title)}</div>
        <div class="a">${escapeHtml(t.artist)} · ${t.format}</div>
      </div>
      <div class="actions">
        <button class="btn ${t.favorite ? 'fav' : ''}" data-fav="${t.id}">${t.favorite ? '★' : '☆'}</button>
        <button class="btn" data-play="${t.id}">听</button>
        <a class="btn" href="/api/tracks/${t.id}/audio" download="${encodeURIComponent(t.file_name)}">存</a>
      </div>`;
    list.appendChild(row);
  }
  list.querySelectorAll('[data-play]').forEach(btn => {
    btn.onclick = () => {
      const p = document.getElementById('player');
      p.src = '/api/tracks/' + btn.dataset.play + '/audio';
      p.play();
    };
  });
  list.querySelectorAll('[data-fav]').forEach(btn => {
    btn.onclick = async () => {
      const t = manifest.tracks.find(x => x.id === btn.dataset.fav);
      if (!t) return;
      const patch = [{
        id: t.id, favorite: !t.favorite,
        custom_mood: t.custom_mood || null,
        custom_palette: t.custom_palette || null,
        updated_at: Math.floor(Date.now()/1000)
      }];
      await fetch('/api/sync/metadata', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify(patch)
      });
      await load();
    };
  });
}
function escapeHtml(s){ return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }
document.getElementById('uploader').onchange = async (e) => {
  const files = e.target.files;
  if (!files || !files.length) return;
  const st = document.getElementById('status');
  st.textContent = `正在上传 ${files.length} 个音频文件并进行声学分析...`;
  const fd = new FormData();
  for (const f of files) fd.append('file', f, f.name);
  const res = await fetch('/api/tracks/upload', { method: 'POST', body: fd });
  const data = await res.json();
  st.textContent = `已完成传输：新增 ${data.imported} 首曲目至桌面曲库`;
  e.target.value = '';
  await load();
};
load();
</script>
</body>
</html>"#;

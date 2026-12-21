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
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio_util::io::ReaderStream;
use tower_http::cors::CorsLayer;

use crate::library::LibraryStore;
use crate::models::{SyncManifest, SyncStatus, TrackSyncPatch};

pub type SyncEventCallback = Arc<dyn Fn() + Send + Sync>;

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

    let ip = local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string());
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

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(
            header::CONTENT_DISPOSITION,
            format!("inline; filename=\"{}\"", track.file_name.replace('"', "")),
        )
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
        let dest = state.library.synced_audio_dir().join(&safe_name);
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

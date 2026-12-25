mod android_bridge;
mod audio_engine;
mod smtc;
mod win_platform;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use audio_engine::{AudioDeviceInfo, SafeAudioEngine};
use base64::Engine as _;
use lume_core::dsp::{
    estimate_lyric_offset_detailed, extract_waveform_peaks, PcmTap, RealtimeAnalyzer, WAVEFORM_BARS,
};
use lume_core::lan_sync::{pull_from_lan_peer, start_lan_sync_server, LanSyncHandle};
use lume_core::library::LibraryStore;
use lume_core::metadata::write_metadata_to_file;
use lume_core::online_meta::{
    auto_enrich_track_online, download_cover_bytes, fetch_candidate_lyrics,
    search_online_candidates,
};
use lume_core::palettes::{curated_palettes, palette_by_mood, resolve_track_palette, rgb_to_hex, ColorEvolver};
use lume_core::updater::check_for_updates as check_updates_core;
use lume_core::{
    AudioTelemetry, EnrichOutcome, HaloConfig, LanPullResult, LibrarySnapshot, LyricAlignOutcome,
    MonitorInfo, MoodId, MoodPalette, OnlineMatchCandidate, PaletteColors, PlaybackMode,
    PlaybackState, Playlist, SyncStatus, Track, TrackToastEvent, UpdateCheckResult,
};
use parking_lot::Mutex;
use smtc::{MediaKeyAction, SmtcController};
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Debug, Clone, serde::Serialize)]
struct PlatformInfo {
    os: &'static str,
    is_mobile: bool,
    overlay_permission: bool,
    audio_permission: bool,
}

struct SharedAppState {
    library: Arc<LibraryStore>,
    audio: SafeAudioEngine,
    pcm_tap: Arc<Mutex<PcmTap>>,
    analyzer: Arc<Mutex<RealtimeAnalyzer>>,
    color_evolver: Mutex<ColorEvolver>,
    playback: Mutex<PlaybackState>,
    smtc: Mutex<Option<SmtcController>>,
    lan_sync: Mutex<Option<LanSyncHandle>>,
    /// None = automatic background logic, Some(true) = force show, Some(false) = force hide
    manual_halo_override: Mutex<Option<bool>>,
    halo_visible_now: AtomicBool,
    /// Physical screen rect `(left, top, right, bottom)` of the background corner toast close button
    halo_toast_hit_rect: Mutex<Option<(i32, i32, i32, i32)>>,
    /// Tracks whether the desktop halo window is currently click-through
    halo_click_through_now: AtomicBool,
    enriching_ids: Mutex<HashSet<String>>,
}

impl SharedAppState {
    fn play_track_by_id(&self, app: &AppHandle, track_id: &str) -> Result<PlaybackState, String> {
        let track = self
            .library
            .get_track(track_id)
            .ok_or_else(|| "找不到该曲目".to_string())?;
        let path = PathBuf::from(&track.file_path);
        if !path.exists() {
            return Err("音频原文件已移动或删除".to_string());
        }

        let cfg = self.library.halo_config();
        let (mood_id, resolved_palette) = resolve_track_palette(&track, cfg.color_mode);
        let mood_meta = palette_by_mood(mood_id);

        self.color_evolver.lock().set_target(mood_id, resolved_palette);
        let decoded_dur = self.audio.load_and_play(path)?;
        let effective_dur = if decoded_dur > 0 { decoded_dur } else { track.duration_ms };
        self.library.increment_play_count(&track.id);

        // Update queue if empty or doesn't include track
        let snap = self.library.snapshot();
        let state_out = {
            let mut pb = self.playback.lock();
            if pb.queue.is_empty() || !pb.queue.iter().any(|id| id == &track.id) {
                pb.queue = snap.tracks.iter().map(|t| t.id.clone()).collect();
            }
            pb.current_track_id = Some(track.id.clone());
            pb.is_playing = true;
            pb.position_ms = 0;
            pb.duration_ms = effective_dur;
            pb.clone()
        };

        // Update Windows SMTC metadata
        if let Some(smtc) = self.smtc.lock().as_mut() {
            let cover_url = if track.has_cover {
                let p = self.library.cover_path(&track.id);
                Some(format!("file:///{}", p.to_string_lossy().replace('\\', "/")))
            } else {
                None
            };
            smtc.set_metadata(
                &track.title,
                &track.artist,
                &track.album,
                cover_url.as_deref(),
                track.duration_ms,
            );
            smtc.set_playback(true);
        }
        let cover_fs_path = if track.has_cover {
            Some(self.library.cover_path(&track.id).to_string_lossy().to_string())
        } else {
            None
        };
        android_bridge::update_playback_notification(
            &track.title,
            &track.artist,
            &track.album,
            true,
            cover_fs_path.as_deref(),
        );

        let _ = app.emit("lume://playback-state", &state_out);

        // Emit optional 3.5-second Liquid Glass track-change capsule to both main & halo windows
        if cfg.show_track_toast {
            let cover_data = if track.has_cover {
                std::fs::read(self.library.cover_path(&track.id)).ok().map(|bytes| {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    format!("data:image/jpeg;base64,{}", b64)
                })
            } else {
                None
            };
            let toast = TrackToastEvent {
                track_id: track.id.clone(),
                title: track.title.clone(),
                artist: track.artist.clone(),
                album: track.album.clone(),
                bpm: track.acoustic.as_ref().map(|a| a.estimated_bpm.round() as u32),
                cover_data,
                mood_label_en: mood_meta.label_en,
                mood_label_zh: mood_meta.label_zh,
                accent_hex: rgb_to_hex(resolved_palette.accent),
                secondary_hex: rgb_to_hex(resolved_palette.secondary),
            };
            let _ = app.emit("lume://track-toast", &toast);
        }

        // Auto-enrich missing cover / lyrics quietly in the background on first play
        if cfg.auto_fetch_meta
            && !track.auto_enriched
            && (!track.has_cover || track.lyrics.is_empty())
        {
            let app_bg = app.clone();
            let tid_bg = track.id.clone();
            if let Some(shared_arc) = app.try_state::<Arc<SharedAppState>>() {
                let st_bg = shared_arc.inner().clone();
                tauri::async_runtime::spawn(async move {
                    let _ = enrich_single_track(app_bg, st_bg, tid_bg, false).await;
                });
            }
        }

        // Backfill real 72-bar whole-track waveform peaks quietly for older tracks
        if track.waveform_peaks.is_empty() {
            let app_wf = app.clone();
            let tid_wf = track.id.clone();
            let path_wf = PathBuf::from(&track.file_path);
            let lib_wf = self.library.clone();
            tauri::async_runtime::spawn(async move {
                let peaks = tokio::task::spawn_blocking(move || {
                    extract_waveform_peaks(&path_wf, WAVEFORM_BARS)
                })
                .await
                .unwrap_or_default();
                if !peaks.is_empty() && lib_wf.set_track_waveform_peaks(&tid_wf, peaks).is_some() {
                    let _ = app_wf.emit("lume://library-updated", &lib_wf.snapshot());
                }
            });
        }

        Ok(state_out)
    }

    fn toggle_play_pause(&self, app: &AppHandle) -> PlaybackState {
        let current_id = self.playback.lock().current_track_id.clone();
        if current_id.is_none() {
            let snap = self.library.snapshot();
            if let Some(first) = snap.tracks.first() {
                if let Ok(st) = self.play_track_by_id(app, &first.id) {
                    return st;
                }
            }
        } else if !self.audio.is_playing() && self.audio.duration_ms() == 0 {
            if let Some(id) = current_id {
                if let Ok(st) = self.play_track_by_id(app, &id) {
                    return st;
                }
            }
        }
        let next_playing = !self.audio.is_playing();
        self.audio.set_playing(next_playing);
        if let Some(smtc) = self.smtc.lock().as_mut() {
            smtc.set_playback(next_playing);
        }
        if let Some(cur_id) = self.playback.lock().current_track_id.clone() {
            if let Some(track) = self.library.get_track(&cur_id) {
                let cov = if track.has_cover {
                    Some(self.library.cover_path(&track.id).to_string_lossy().to_string())
                } else {
                    None
                };
                android_bridge::update_playback_notification(
                    &track.title,
                    &track.artist,
                    &track.album,
                    next_playing,
                    cov.as_deref(),
                );
            }
        }
        let state_out = {
            let mut pb = self.playback.lock();
            pb.is_playing = next_playing;
            pb.position_ms = self.audio.position_ms();
            pb.clone()
        };
        let _ = app.emit("lume://playback-state", &state_out);
        state_out
    }

    fn advance_track(&self, app: &AppHandle, delta: i32) -> PlaybackState {
        let next_id = {
            let pb = self.playback.lock();
            let queue = if !pb.queue.is_empty() {
                pb.queue.clone()
            } else {
                self.library
                    .snapshot()
                    .tracks
                    .into_iter()
                    .map(|t| t.id)
                    .collect()
            };
            if queue.is_empty() {
                return pb.clone();
            }
            if pb.playback_mode == PlaybackMode::LoopOne && delta == 0 {
                pb.current_track_id.clone()
            } else if pb.playback_mode == PlaybackMode::Shuffle && queue.len() > 1 {
                let seed = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.subsec_nanos() as usize)
                    .unwrap_or(1);
                let cur = pb.current_track_id.as_deref();
                let mut idx = seed % queue.len();
                if Some(queue[idx].as_str()) == cur {
                    idx = (idx + 1) % queue.len();
                }
                Some(queue[idx].clone())
            } else {
                let cur_idx = pb
                    .current_track_id
                    .as_deref()
                    .and_then(|id| queue.iter().position(|q| q == id))
                    .unwrap_or(0) as i32;
                let step = if delta == 0 { 1 } else { delta };
                let next_idx = (cur_idx + step).rem_euclid(queue.len() as i32) as usize;
                Some(queue[next_idx].clone())
            }
        };

        if let Some(id) = next_id {
            if let Ok(st) = self.play_track_by_id(app, &id) {
                return st;
            }
        }
        self.playback.lock().clone()
    }

    fn refresh_active_palette(&self) {
        let cur_id = self.playback.lock().current_track_id.clone();
        if let Some(id) = cur_id {
            if let Some(track) = self.library.get_track(&id) {
                let cfg = self.library.halo_config();
                let (mood_id, resolved) = resolve_track_palette(&track, cfg.color_mode);
                self.color_evolver.lock().set_target(mood_id, resolved);
            }
        }
    }

    fn refresh_smtc_if_current(&self, track_id: &str) {
        let is_current = self.playback.lock().current_track_id.as_deref() == Some(track_id);
        if !is_current {
            return;
        }
        if let Some(track) = self.library.get_track(track_id) {
            if let Some(smtc) = self.smtc.lock().as_mut() {
                let cover_url = if track.has_cover {
                    let p = self.library.cover_path(&track.id);
                    Some(format!("file:///{}", p.to_string_lossy().replace('\\', "/")))
                } else {
                    None
                };
                smtc.set_metadata(
                    &track.title,
                    &track.artist,
                    &track.album,
                    cover_url.as_deref(),
                    track.duration_ms,
                );
            }
        }
    }
}

async fn enrich_single_track(
    app: AppHandle,
    state: Arc<SharedAppState>,
    track_id: String,
    force: bool,
) -> Result<EnrichOutcome, String> {
    {
        let mut active = state.enriching_ids.lock();
        if !active.insert(track_id.clone()) {
            return Ok(EnrichOutcome {
                track_id,
                cover_updated: false,
                lyrics_updated: false,
                cover_source: None,
                lyrics_source: None,
                message: "该曲目正在匹配中…".to_string(),
            });
        }
    }

    struct Guard {
        state: Arc<SharedAppState>,
        id: String,
    }
    impl Drop for Guard {
        fn drop(&mut self) {
            self.state.enriching_ids.lock().remove(&self.id);
        }
    }
    let _guard = Guard {
        state: state.clone(),
        id: track_id.clone(),
    };

    let Some(track) = state.library.get_track(&track_id) else {
        return Err("找不到该曲目".to_string());
    };

    if !force && track.has_cover && !track.lyrics.is_empty() {
        return Ok(EnrichOutcome {
            track_id,
            cover_updated: false,
            lyrics_updated: false,
            cover_source: None,
            lyrics_source: None,
            message: "封面与歌词均已完备".to_string(),
        });
    }

    // When force is true, allow re-matching missing pieces (or both if user explicitly invokes)
    let assets = auto_enrich_track_online(&track).await?;

    let mut cover_updated = false;
    let mut lyrics_updated = false;

    if let Some(bytes) = assets.cover_bytes {
        if state.library.apply_track_cover_bytes(&track_id, &bytes).is_ok() {
            cover_updated = true;
        }
    }
    if let Some(lyrics) = assets.lyrics {
        // Keep online synced lyrics cleanly at 0ms by default (never auto-overwrite with speculative acoustic shift)
        if state.library.set_track_lyrics(&track_id, lyrics).is_some() {
            lyrics_updated = true;
        }
    }
    if assets.suggested_title.is_some()
        || assets.suggested_artist.is_some()
        || assets.suggested_album.is_some()
    {
        let _ = state.library.update_track_info(
            &track_id,
            assets.suggested_title,
            assets.suggested_artist,
            assets.suggested_album,
        );
    }

    state.library.mark_auto_enriched(&track_id);

    if cover_updated || lyrics_updated {
        state.refresh_active_palette();
        state.refresh_smtc_if_current(&track_id);
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }

    let message = match (cover_updated, lyrics_updated) {
        (true, true) => "已自动匹配高清封面与同步歌词".to_string(),
        (true, false) => "已匹配高清封面（此曲暂无在线歌词或为纯音乐）".to_string(),
        (false, true) => "已匹配精准时间轴歌词".to_string(),
        (false, false) => {
            if track.has_cover && !track.lyrics.is_empty() {
                "封面与歌词均已完备".to_string()
            } else {
                "暂未找到高匹配度资源，可尝试手动输入关键词搜索".to_string()
            }
        }
    };

    Ok(EnrichOutcome {
        track_id,
        cover_updated,
        lyrics_updated,
        cover_source: assets.cover_source,
        lyrics_source: assets.lyrics_source,
        message,
    })
}

#[allow(dead_code)]
fn window_hwnd_raw(win: &WebviewWindow) -> Option<isize> {
    #[cfg(windows)]
    {
        win.hwnd().ok().map(|h| h.0 as isize)
    }
    #[cfg(not(windows))]
    {
        let _ = win;
        None
    }
}

fn sync_halo_window_visibility(app: &AppHandle, state: &SharedAppState, show: bool, cfg: &HaloConfig) {
    let was_visible = state.halo_visible_now.load(Ordering::Relaxed);
    if show == was_visible {
        return;
    }
    #[cfg(desktop)]
    {
        if let Some(halo_win) = app.get_webview_window("halo") {
            if show {
                if let Some(hwnd) = window_hwnd_raw(&halo_win) {
                    win_platform::configure_halo_hwnd(
                        hwnd,
                        &cfg.monitor_mode,
                        cfg.exclude_from_capture,
                        cfg.avoid_taskbar,
                        true,
                    );
                }
                let _ = halo_win.set_ignore_cursor_events(true);
                state.halo_click_through_now.store(true, Ordering::Relaxed);
                let _ = halo_win.show();
                state.halo_visible_now.store(true, Ordering::Relaxed);
                let _ = app.emit("lume://halo-visibility", true);
            } else {
                *state.halo_toast_hit_rect.lock() = None;
                if let Some(hwnd) = window_hwnd_raw(&halo_win) {
                    win_platform::set_halo_click_through(hwnd, true);
                }
                let _ = halo_win.set_ignore_cursor_events(true);
                state.halo_click_through_now.store(true, Ordering::Relaxed);
                let _ = app.emit("lume://halo-visibility", false);
                let _ = halo_win.hide();
                state.halo_visible_now.store(false, Ordering::Relaxed);
            }
        }
    }
    #[cfg(target_os = "android")]
    {
        let actual = android_bridge::set_halo_visible(show, cfg);
        state.halo_visible_now.store(actual, Ordering::Relaxed);
        let _ = app.emit("lume://halo-visibility", actual);
    }
}

fn apply_halo_window_geometry(app: &AppHandle, cfg: &HaloConfig, show_now: bool) {
    #[cfg(desktop)]
    {
        if let Some(halo_win) = app.get_webview_window("halo") {
            if let Some(hwnd) = window_hwnd_raw(&halo_win) {
                win_platform::configure_halo_hwnd(
                    hwnd,
                    &cfg.monitor_mode,
                    cfg.exclude_from_capture,
                    cfg.avoid_taskbar,
                    show_now,
                );
            }
            let _ = halo_win.set_ignore_cursor_events(true);
        }
    }
    #[cfg(target_os = "android")]
    {
        let _ = (app, show_now);
        android_bridge::update_halo_config(cfg);
    }
}

// ======================= Tauri Commands =======================

#[tauri::command]
fn get_library(state: State<'_, Arc<SharedAppState>>) -> LibrarySnapshot {
    state.library.snapshot()
}

#[tauri::command]
fn get_palettes() -> Vec<MoodPalette> {
    curated_palettes()
}

#[tauri::command]
async fn import_paths(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    paths: Vec<String>,
) -> Result<Vec<Track>, String> {
    let lib = state.library.clone();
    let path_bufs: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    let (added, matched) = tokio::task::spawn_blocking(move || lib.import_paths_detailed(&path_bufs))
        .await
        .map_err(|e| e.to_string())?;
    let snap = state.library.snapshot();
    let _ = app.emit("lume://library-updated", &snap);

    // Quietly auto-enrich newly imported tracks missing covers or lyrics
    if snap.halo_config.auto_fetch_meta {
        let to_enrich: Vec<String> = added
            .iter()
            .filter(|t| !t.has_cover || t.lyrics.is_empty())
            .take(12)
            .map(|t| t.id.clone())
            .collect();
        if !to_enrich.is_empty() {
            let app_bg = app.clone();
            let st_bg = state.inner().clone();
            tauri::async_runtime::spawn(async move {
                for tid in to_enrich {
                    let _ = enrich_single_track(app_bg.clone(), st_bg.clone(), tid, false).await;
                }
            });
        }
    }

    Ok(matched)
}

#[tauri::command]
fn get_audio_devices(state: State<'_, Arc<SharedAppState>>) -> Vec<AudioDeviceInfo> {
    state.audio.list_output_devices()
}

#[tauri::command]
fn set_audio_device(
    state: State<'_, Arc<SharedAppState>>,
    device_name: Option<String>,
) -> Vec<AudioDeviceInfo> {
    state.audio.set_output_device(device_name);
    std::thread::sleep(Duration::from_millis(80));
    state.audio.list_output_devices()
}

#[tauri::command]
async fn rescan_folders(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
) -> Result<Vec<Track>, String> {
    let lib = state.library.clone();
    let added = tokio::task::spawn_blocking(move || lib.rescan_watched_folders())
        .await
        .map_err(|e| e.to_string())?;
    let snap = state.library.snapshot();
    let _ = app.emit("lume://library-updated", &snap);
    Ok(added)
}

#[tauri::command]
fn remove_track(app: AppHandle, state: State<'_, Arc<SharedAppState>>, track_id: String) -> bool {
    let removed = state.library.remove_track(&track_id);
    if removed {
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    removed
}

#[tauri::command]
fn toggle_favorite(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
) -> Option<Track> {
    let res = state.library.toggle_favorite(&track_id);
    if res.is_some() {
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    res
}

#[tauri::command]
fn set_track_mood(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    custom_mood: Option<MoodId>,
    custom_palette: Option<PaletteColors>,
) -> Option<Track> {
    let res = state
        .library
        .set_track_palette_override(&track_id, custom_mood, custom_palette);
    if res.is_some() {
        state.refresh_active_palette();
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    res
}

#[tauri::command]
fn get_track_cover_data(state: State<'_, Arc<SharedAppState>>, track_id: String) -> Option<String> {
    let path = state.library.cover_path(&track_id);
    let bytes = std::fs::read(path).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:image/jpeg;base64,{}", b64))
}

#[tauri::command]
async fn search_track_metadata(
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    query: Option<String>,
) -> Result<Vec<OnlineMatchCandidate>, String> {
    let track = state
        .library
        .get_track(&track_id)
        .ok_or_else(|| "找不到该曲目".to_string())?;
    search_online_candidates(&track.title, &track.artist, track.duration_ms, query.as_deref()).await
}

#[tauri::command]
async fn auto_enrich_track(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
) -> Result<EnrichOutcome, String> {
    enrich_single_track(app, state.inner().clone(), track_id, true).await
}

#[tauri::command]
async fn auto_enrich_library(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
) -> Result<u32, String> {
    let pending = state.library.tracks_needing_enrichment(true);
    let mut updated_count = 0u32;
    for track in pending {
        if let Ok(res) = enrich_single_track(app.clone(), state.inner().clone(), track.id, true).await {
            if res.cover_updated || res.lyrics_updated {
                updated_count += 1;
            }
        }
    }
    Ok(updated_count)
}

#[tauri::command]
async fn apply_online_candidate(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    candidate: OnlineMatchCandidate,
    apply_cover: bool,
    apply_lyrics: bool,
    apply_tags: bool,
) -> Result<EnrichOutcome, String> {
    let mut cover_updated = false;
    let mut lyrics_updated = false;

    if apply_cover {
        if let Some(url) = &candidate.cover_url {
            let bytes = download_cover_bytes(url).await?;
            state.library.apply_track_cover_bytes(&track_id, &bytes)?;
            cover_updated = true;
        }
    }

    if apply_lyrics {
        let parsed = fetch_candidate_lyrics(&candidate).await?;
        if !parsed.is_empty() {
            // Preserve authentic online LRC timestamps at 0ms; user can tap-sync or run acoustic alignment on demand
            state.library.set_track_lyrics(&track_id, parsed);
            lyrics_updated = true;
        }
    }

    if apply_tags {
        let title = if candidate.title.trim().is_empty() {
            None
        } else {
            Some(candidate.title.clone())
        };
        let artist = if candidate.artist.trim().is_empty() {
            None
        } else {
            Some(candidate.artist.clone())
        };
        let album = if candidate.album.trim().is_empty() {
            None
        } else {
            Some(candidate.album.clone())
        };
        let _ = state.library.update_track_info(&track_id, title, artist, album);
    }

    state.library.mark_auto_enriched(&track_id);
    state.refresh_active_palette();
    state.refresh_smtc_if_current(&track_id);
    let _ = app.emit("lume://library-updated", &state.library.snapshot());

    let message = match (cover_updated, lyrics_updated) {
        (true, true) => format!("已应用「{}」的封面与歌词", candidate.title),
        (true, false) => format!("已应用「{}」的封面", candidate.title),
        (false, true) => format!("已应用「{}」的歌词", candidate.title),
        (false, false) => {
            if apply_tags {
                "已更新曲目信息".to_string()
            } else {
                "该候选暂不包含所选资源".to_string()
            }
        }
    };

    Ok(EnrichOutcome {
        track_id,
        cover_updated,
        lyrics_updated,
        cover_source: if cover_updated {
            Some(candidate.source_label.clone())
        } else {
            None
        },
        lyrics_source: if lyrics_updated {
            Some(candidate.source_label)
        } else {
            None
        },
        message,
    })
}

#[tauri::command]
fn set_track_cover_file(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    image_path: String,
) -> Result<Track, String> {
    let bytes = std::fs::read(&image_path).map_err(|e| format!("读取本地图片失败：{}", e))?;
    let updated = state.library.apply_track_cover_bytes(&track_id, &bytes)?;
    state.refresh_active_palette();
    state.refresh_smtc_if_current(&track_id);
    let _ = app.emit("lume://library-updated", &state.library.snapshot());
    Ok(updated)
}

#[tauri::command]
fn import_track_lyrics_file(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    lrc_path: String,
) -> Result<Track, String> {
    let raw = std::fs::read_to_string(&lrc_path).map_err(|e| format!("读取歌词文件失败：{}", e))?;
    let updated = state
        .library
        .set_track_lyrics_raw(&track_id, &raw)
        .ok_or_else(|| "找不到该曲目".to_string())?;
    let _ = app.emit("lume://library-updated", &state.library.snapshot());
    Ok(updated)
}

#[tauri::command]
fn update_track_lyrics_text(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    raw_lrc: String,
) -> Result<Track, String> {
    let updated = state
        .library
        .set_track_lyrics_raw(&track_id, &raw_lrc)
        .ok_or_else(|| "找不到该曲目".to_string())?;
    let _ = app.emit("lume://library-updated", &state.library.snapshot());
    Ok(updated)
}

#[tauri::command]
fn set_track_lyric_offset(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    offset_ms: i64,
) -> Option<Track> {
    let updated = state.library.set_track_lyric_offset(&track_id, offset_ms);
    if updated.is_some() {
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    updated
}

#[tauri::command]
async fn auto_align_track_lyrics(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
) -> Result<LyricAlignOutcome, String> {
    let track = state
        .library
        .get_track(&track_id)
        .ok_or_else(|| "找不到该曲目".to_string())?;
    if track.lyrics.is_empty() {
        return Err("当前曲目还没有歌词".to_string());
    }
    let path = PathBuf::from(&track.file_path);
    let lyrics = track.lyrics.clone();
    let estimate = tokio::task::spawn_blocking(move || estimate_lyric_offset_detailed(&path, &lyrics))
        .await
        .map_err(|e| format!("声学分析线程异常：{}", e))??;

    let updated = state
        .library
        .set_track_lyric_offset(&track_id, estimate.offset_ms)
        .ok_or_else(|| "更新歌词偏移失败".to_string())?;
    let _ = app.emit("lume://library-updated", &state.library.snapshot());

    let conf_pct = (estimate.confidence * 100.0).round() as u32;
    let abs_sec = (estimate.offset_ms.abs() as f64) / 1000.0;
    let message = if estimate.offset_ms == 0 {
        if estimate.confidence >= 0.35 {
            format!(
                "声学检测完成：当前歌词与演唱基本同步（0.0s，置信度 {}%）",
                conf_pct
            )
        } else {
            "伴奏混叠或循环节拍较重，已保持 0.0s；建议播放时直接点「唱到这句 · 瞬间对齐」".to_string()
        }
    } else {
        let dir = if estimate.offset_ms > 0 { "提前" } else { "延后" };
        format!(
            "已按人声声学波形将歌词{} {:.2}s（置信度 {}%）",
            dir, abs_sec, conf_pct
        )
    };

    Ok(LyricAlignOutcome {
        track: updated,
        offset_ms: estimate.offset_ms,
        confidence: estimate.confidence,
        message,
    })
}

#[tauri::command]
fn update_track_info(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    title: String,
    artist: String,
    album: String,
) -> Option<Track> {
    let updated = state
        .library
        .update_track_info(&track_id, Some(title), Some(artist), Some(album));
    if updated.is_some() {
        state.refresh_smtc_if_current(&track_id);
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    updated
}

#[tauri::command]
async fn embed_metadata_to_file(
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
) -> Result<String, String> {
    let track = state
        .library
        .get_track(&track_id)
        .ok_or_else(|| "找不到该曲目".to_string())?;
    let cover_path = if track.has_cover {
        Some(state.library.cover_path(&track_id))
    } else {
        None
    };
    tokio::task::spawn_blocking(move || write_metadata_to_file(&track, cover_path.as_deref()))
        .await
        .map_err(|e| e.to_string())??;
    Ok("已无损写入音频标签（传到手机/其他播放器也将保留封面与歌词）".to_string())
}

#[tauri::command]
fn create_playlist(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    name: String,
    description: String,
) -> Playlist {
    let pl = state.library.create_playlist(name, description);
    let _ = app.emit("lume://library-updated", &state.library.snapshot());
    pl
}

#[tauri::command]
fn delete_playlist(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    playlist_id: String,
) -> bool {
    let ok = state.library.delete_playlist(&playlist_id);
    if ok {
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    ok
}

#[tauri::command]
fn add_to_playlist(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    playlist_id: String,
    track_id: String,
) -> Option<Playlist> {
    let pl = state.library.add_track_to_playlist(&playlist_id, &track_id);
    if pl.is_some() {
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    pl
}

#[tauri::command]
fn remove_from_playlist(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    playlist_id: String,
    track_id: String,
) -> Option<Playlist> {
    let pl = state
        .library
        .remove_track_from_playlist(&playlist_id, &track_id);
    if pl.is_some() {
        let _ = app.emit("lume://library-updated", &state.library.snapshot());
    }
    pl
}

#[tauri::command]
fn get_playback_state(state: State<'_, Arc<SharedAppState>>) -> PlaybackState {
    let mut pb = state.playback.lock().clone();
    pb.position_ms = state.audio.position_ms();
    pb.is_playing = state.audio.is_playing();
    pb.halo_active = state.halo_visible_now.load(Ordering::Relaxed);
    pb
}

#[tauri::command]
fn play_track(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    queue: Option<Vec<String>>,
) -> Result<PlaybackState, String> {
    if let Some(q) = queue {
        state.playback.lock().queue = q;
    }
    state.play_track_by_id(&app, &track_id)
}

#[tauri::command]
fn toggle_play_pause(app: AppHandle, state: State<'_, Arc<SharedAppState>>) -> PlaybackState {
    state.toggle_play_pause(&app)
}

#[tauri::command]
fn next_track(app: AppHandle, state: State<'_, Arc<SharedAppState>>) -> PlaybackState {
    state.advance_track(&app, 1)
}

#[tauri::command]
fn prev_track(app: AppHandle, state: State<'_, Arc<SharedAppState>>) -> PlaybackState {
    state.advance_track(&app, -1)
}

#[tauri::command]
fn seek_to(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    position_ms: u64,
) -> PlaybackState {
    state.audio.seek(position_ms);
    let mut pb = state.playback.lock();
    pb.position_ms = position_ms;
    let out = pb.clone();
    let _ = app.emit("lume://playback-state", &out);
    out
}

#[tauri::command]
fn set_volume(app: AppHandle, state: State<'_, Arc<SharedAppState>>, volume: f32) -> PlaybackState {
    state.audio.set_volume(volume);
    let mut pb = state.playback.lock();
    pb.volume = volume.clamp(0.0, 1.0);
    let out = pb.clone();
    let _ = app.emit("lume://playback-state", &out);
    out
}

#[tauri::command]
fn set_playback_mode(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    mode: PlaybackMode,
) -> PlaybackState {
    let mut pb = state.playback.lock();
    pb.playback_mode = mode;
    let out = pb.clone();
    let _ = app.emit("lume://playback-state", &out);
    out
}

#[tauri::command]
fn get_monitors() -> Vec<MonitorInfo> {
    win_platform::enumerate_monitors()
}

#[tauri::command]
fn update_halo_config(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    config: HaloConfig,
) -> HaloConfig {
    state.library.set_halo_config(config.clone());
    state.refresh_active_palette();
    let visible = state.halo_visible_now.load(Ordering::Relaxed);
    apply_halo_window_geometry(&app, &config, visible);
    let _ = app.emit("lume://halo-config", &config);
    config
}

#[tauri::command]
fn get_platform_info() -> PlatformInfo {
    PlatformInfo {
        os: std::env::consts::OS,
        is_mobile: cfg!(any(target_os = "android", target_os = "ios")),
        overlay_permission: android_bridge::has_overlay_permission(),
        audio_permission: android_bridge::has_audio_permission(),
    }
}

#[tauri::command]
fn request_android_permissions(kind: String) -> bool {
    match kind.as_str() {
        "overlay" => android_bridge::request_overlay_permission(),
        "audio" | "media" => android_bridge::request_audio_permission(),
        "camera" => android_bridge::request_camera_permission(),
        _ => false,
    }
}

#[tauri::command]
async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    let current = env!("CARGO_PKG_VERSION");
    let platform = if cfg!(target_os = "android") {
        "android"
    } else {
        "windows"
    };
    check_updates_core(current, platform).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("仅支持打开 http/https 链接".to_string());
    }
    #[cfg(target_os = "android")]
    {
        android_bridge::open_external_url(trimmed)
    }
    #[cfg(not(target_os = "android"))]
    {
        win_platform::open_external_url(trimmed)
    }
}

#[tauri::command]
async fn scan_android_music(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
) -> Result<Vec<Track>, String> {
    if !android_bridge::has_audio_permission() {
        let _ = android_bridge::request_audio_permission();
        return Err("请在系统弹窗中授予音频读取权限后再次扫描".to_string());
    }
    let dirs = android_bridge::scan_android_music_dirs();
    if dirs.is_empty() {
        return Ok(Vec::new());
    }
    let lib = state.library.clone();
    let (_added, matched) = tokio::task::spawn_blocking(move || lib.import_paths_detailed(&dirs))
        .await
        .map_err(|e| e.to_string())?;
    let snap = state.library.snapshot();
    let _ = app.emit("lume://library-updated", &snap);
    Ok(matched)
}

#[tauri::command]
async fn import_audio_bytes(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    filename: String,
    data_base64: String,
) -> Result<Vec<Track>, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|e| format!("解析音频数据失败：{}", e))?;
    if bytes.is_empty() {
        return Err("音频文件为空".to_string());
    }
    let safe_name: String = filename
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let final_name = if safe_name.trim().is_empty() {
        format!("import_{}.mp3", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
    } else {
        safe_name
    };
    let dest = state.library.synced_audio_dir().join(&final_name);
    tokio::fs::write(&dest, &bytes)
        .await
        .map_err(|e| format!("保存导入音频失败：{}", e))?;

    let lib = state.library.clone();
    let dest_clone = dest.clone();
    let (added, matched) =
        tokio::task::spawn_blocking(move || lib.import_paths_detailed(&[dest_clone]))
            .await
            .map_err(|e| e.to_string())?;
    let snap = state.library.snapshot();
    let _ = app.emit("lume://library-updated", &snap);

    if snap.halo_config.auto_fetch_meta {
        let to_enrich: Vec<String> = added
            .iter()
            .filter(|t| !t.has_cover || t.lyrics.is_empty())
            .take(6)
            .map(|t| t.id.clone())
            .collect();
        if !to_enrich.is_empty() {
            let app_bg = app.clone();
            let st_bg = state.inner().clone();
            tauri::async_runtime::spawn(async move {
                for tid in to_enrich {
                    let _ = enrich_single_track(app_bg.clone(), st_bg.clone(), tid, false).await;
                }
            });
        }
    }

    Ok(matched)
}

#[tauri::command]
fn import_cover_bytes(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    track_id: String,
    data_base64: String,
) -> Result<Track, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.trim())
        .map_err(|e| format!("解析图片数据失败：{}", e))?;
    let updated = state.library.apply_track_cover_bytes(&track_id, &bytes)?;
    state.refresh_active_palette();
    state.refresh_smtc_if_current(&track_id);
    let _ = app.emit("lume://library-updated", &state.library.snapshot());
    Ok(updated)
}

#[tauri::command]
async fn pull_from_lan_peer_cmd(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    peer_url: String,
) -> Result<LanPullResult, String> {
    let app_prog = app.clone();
    let progress_cb = Arc::new(move |p: lume_core::LanPullProgress| {
        let _ = app_prog.emit("lume://sync-progress", &p);
    });
    let res = pull_from_lan_peer(state.library.clone(), &peer_url, Some(progress_cb)).await?;
    let _ = app.emit("lume://library-updated", &state.library.snapshot());
    Ok(res)
}

#[tauri::command]
fn toggle_halo_manual(app: AppHandle, state: State<'_, Arc<SharedAppState>>) -> bool {
    #[cfg(target_os = "android")]
    {
        if !android_bridge::has_overlay_permission() {
            android_bridge::request_overlay_permission();
            return false;
        }
    }
    let currently_visible = state.halo_visible_now.load(Ordering::Relaxed);
    let target = !currently_visible;
    *state.manual_halo_override.lock() = Some(target);
    let cfg = state.library.halo_config();
    sync_halo_window_visibility(&app, &state, target, &cfg);
    state.halo_visible_now.load(Ordering::Relaxed)
}

#[tauri::command]
fn enter_halo_now(app: AppHandle, state: State<'_, Arc<SharedAppState>>) -> bool {
    #[cfg(target_os = "android")]
    {
        if !android_bridge::has_overlay_permission() {
            android_bridge::request_overlay_permission();
            return false;
        }
    }
    let mut cfg = state.library.halo_config();
    if !cfg.enabled {
        cfg.enabled = true;
        state.library.set_halo_config(cfg.clone());
        let _ = app.emit("lume://halo-config", &cfg);
    }
    *state.manual_halo_override.lock() = Some(true);
    #[cfg(desktop)]
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.minimize();
    }
    sync_halo_window_visibility(&app, &state, true, &cfg);
    state.halo_visible_now.load(Ordering::Relaxed)
}

#[tauri::command]
fn set_halo_toast_hit_rect(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
    left: Option<f64>,
    top: Option<f64>,
    right: Option<f64>,
    bottom: Option<f64>,
) {
    #[cfg(desktop)]
    {
        if let (Some(l), Some(t), Some(r), Some(b)) = (left, top, right, bottom) {
            if let Some(halo_win) = app.get_webview_window("halo") {
                let scale = halo_win.scale_factor().unwrap_or(1.0);
                let pos = halo_win.outer_position().map(|p| (p.x, p.y)).unwrap_or((0, 0));
                let phys_l = pos.0 + (l * scale).floor() as i32;
                let phys_t = pos.1 + (t * scale).floor() as i32;
                let phys_r = pos.0 + (r * scale).ceil() as i32;
                let phys_b = pos.1 + (b * scale).ceil() as i32;
                *state.halo_toast_hit_rect.lock() = Some((phys_l, phys_t, phys_r, phys_b));
                return;
            }
        }
        *state.halo_toast_hit_rect.lock() = None;
        if !state.halo_click_through_now.swap(true, Ordering::Relaxed) {
            if let Some(halo_win) = app.get_webview_window("halo") {
                if let Some(hwnd) = window_hwnd_raw(&halo_win) {
                    win_platform::set_halo_click_through(hwnd, true);
                }
                let _ = halo_win.set_ignore_cursor_events(true);
            }
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, state, left, top, right, bottom);
    }
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) {
    #[cfg(desktop)]
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.hide();
    }
    #[cfg(not(desktop))]
    let _ = app;
}

#[tauri::command]
fn show_main_window(app: AppHandle, state: State<'_, Arc<SharedAppState>>) {
    *state.manual_halo_override.lock() = None;
    #[cfg(desktop)]
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
    #[cfg(not(desktop))]
    let _ = app;
}

#[tauri::command]
fn get_sync_status(state: State<'_, Arc<SharedAppState>>) -> SyncStatus {
    if let Some(handle) = state.lan_sync.lock().as_ref() {
        handle.status()
    } else {
        SyncStatus {
            running: false,
            url: String::new(),
            qr_svg: String::new(),
            port: 0,
            device_name: "乐棱桌面端".to_string(),
            transferred_count: 0,
        }
    }
}

#[tauri::command]
async fn start_lan_sync(
    app: AppHandle,
    state: State<'_, Arc<SharedAppState>>,
) -> Result<SyncStatus, String> {
    if let Some(existing) = state.lan_sync.lock().as_ref() {
        return Ok(existing.status());
    }
    let device_name = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "乐棱桌面端".to_string());
    let app_cb = app.clone();
    let lib_cb = state.library.clone();
    let handle = start_lan_sync_server(
        state.library.clone(),
        format!("{} · 乐棱", device_name),
        Arc::new(move || {
            let _ = app_cb.emit("lume://library-updated", &lib_cb.snapshot());
        }),
    )
    .await?;
    let status = handle.status();
    *state.lan_sync.lock() = Some(handle);
    Ok(status)
}

#[tauri::command]
fn stop_lan_sync(state: State<'_, Arc<SharedAppState>>) -> SyncStatus {
    if let Some(mut handle) = state.lan_sync.lock().take() {
        handle.stop();
    }
    SyncStatus {
        running: false,
        url: String::new(),
        qr_svg: String::new(),
        port: 0,
        device_name: "乐棱桌面端".to_string(),
        transferred_count: 0,
    }
}

// ======================= App Bootstrap =======================

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("lume_desktop=info,lume_core=info,warn")
        .try_init();

    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    builder
        .setup(move |app| {
            let app_handle = app.handle().clone();

            #[cfg(target_os = "android")]
            let data_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .join("Yueleng");

            #[cfg(not(target_os = "android"))]
            let data_dir = {
                let local_base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
                let dir = local_base.join("Yueleng");
                let legacy_dir = local_base.join("YuelengLume");
                if !dir.exists() && legacy_dir.exists() {
                    let _ = std::fs::rename(&legacy_dir, &dir);
                }
                dir
            };

            let library = Arc::new(LibraryStore::open(data_dir));
            let pcm_tap = Arc::new(Mutex::new(PcmTap::new(48000)));
            let analyzer = Arc::new(Mutex::new(RealtimeAnalyzer::new(48000)));
            let audio = SafeAudioEngine::new(pcm_tap.clone());

            let state = Arc::new(SharedAppState {
                library,
                audio,
                pcm_tap,
                analyzer,
                color_evolver: Mutex::new(ColorEvolver::new()),
                playback: Mutex::new(PlaybackState::default()),
                smtc: Mutex::new(None),
                lan_sync: Mutex::new(None),
                manual_halo_override: Mutex::new(None),
                halo_visible_now: AtomicBool::new(false),
                halo_toast_hit_rect: Mutex::new(None),
                halo_click_through_now: AtomicBool::new(true),
                enriching_ids: Mutex::new(HashSet::new()),
            });

            app.manage(state.clone());

            // Initialize Halo overlay attributes
            let cfg = state.library.halo_config();
            apply_halo_window_geometry(&app_handle, &cfg, false);

            // Media key action channel (used by Windows SMTC + Android Foreground Notification / MediaSession)
            let (media_tx, media_rx) = std::sync::mpsc::channel::<MediaKeyAction>();
            android_bridge::register_media_sender(media_tx.clone());

            {
                let app_tile = app_handle.clone();
                let st_tile = state.clone();
                android_bridge::register_tile_toggle_callback(Box::new(move || {
                    let cur = st_tile.halo_visible_now.load(Ordering::Relaxed);
                    let next = !cur;
                    *st_tile.manual_halo_override.lock() = Some(next);
                    let c = st_tile.library.halo_config();
                    sync_halo_window_visibility(&app_tile, &st_tile, next, &c);
                }));
            }

            // Initialize Windows SMTC (keyboard media keys & system flyout)
            #[cfg(desktop)]
            {
                let main_hwnd = app_handle
                    .get_webview_window("main")
                    .and_then(|w| window_hwnd_raw(&w));
                *state.smtc.lock() = Some(SmtcController::new(main_hwnd, media_tx));
            }
            #[cfg(not(desktop))]
            {
                *state.smtc.lock() = Some(SmtcController::new(None, media_tx));
            }

            // Media key action listener thread
            {
                let app_m = app_handle.clone();
                let st_m = state.clone();
                std::thread::spawn(move || {
                    while let Ok(action) = media_rx.recv() {
                        match action {
                            MediaKeyAction::Play => {
                                if !st_m.audio.is_playing() {
                                    st_m.toggle_play_pause(&app_m);
                                }
                            }
                            MediaKeyAction::Pause => {
                                if st_m.audio.is_playing() {
                                    st_m.toggle_play_pause(&app_m);
                                }
                            }
                            MediaKeyAction::Toggle => {
                                st_m.toggle_play_pause(&app_m);
                            }
                            MediaKeyAction::Next => {
                                st_m.advance_track(&app_m, 1);
                            }
                            MediaKeyAction::Previous => {
                                st_m.advance_track(&app_m, -1);
                            }
                            MediaKeyAction::Stop => {
                                st_m.audio.stop();
                            }
                        }
                    }
                });
            }

            // System Tray Icon & Menu (Desktop only)
            #[cfg(desktop)]
            if let Ok(menu) = build_tray_menu(&app_handle) {
                let mut builder = TrayIconBuilder::with_id("lume-tray")
                    .menu(&menu)
                    .tooltip("乐棱")
                    .show_menu_on_left_click(false);
                if let Some(icon) = app.default_window_icon().cloned() {
                    builder = builder.icon(icon);
                }
                let app_t = app_handle.clone();
                let st_t = state.clone();
                let _ = builder
                    .on_menu_event(move |app, event| match event.id.as_ref() {
                        "show" => {
                            *st_t.manual_halo_override.lock() = None;
                            if let Some(w) = app.get_webview_window("main") {
                                let _ = w.unminimize();
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                        "toggle_halo" => {
                            let cur = st_t.halo_visible_now.load(Ordering::Relaxed);
                            *st_t.manual_halo_override.lock() = Some(!cur);
                            let c = st_t.library.halo_config();
                            sync_halo_window_visibility(app, &st_t, !cur, &c);
                        }
                        "play_pause" => {
                            st_t.toggle_play_pause(app);
                        }
                        "next" => {
                            st_t.advance_track(app, 1);
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(move |_tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            if let Some(w) = app_t.get_webview_window("main") {
                                let _ = w.unminimize();
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                    })
                    .build(app);
            }

            // Global Hotkey: Ctrl+Alt+L toggles Immersive Edge Halo instantly (Desktop only)
            #[cfg(desktop)]
            {
                let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyL);
                let st_hk = state.clone();
                let _ = app_handle
                    .global_shortcut()
                    .on_shortcut(shortcut, move |app, _s, event| {
                        if event.state == ShortcutState::Pressed {
                            let cur = st_hk.halo_visible_now.load(Ordering::Relaxed);
                            let next = !cur;
                            *st_hk.manual_halo_override.lock() = Some(next);
                            let c = st_hk.library.halo_config();
                            sync_halo_window_visibility(app, &st_hk, next, &c);
                        }
                    });
            }

            // Adaptive 60Hz / 30Hz Telemetry, Fullscreen Avoidance & Auto-Halo Loop
            {
                let app_loop = app_handle.clone();
                let st_loop = state.clone();
                std::thread::spawn(move || {
                    let mut last_tick = Instant::now();
                    let mut last_env_check = Instant::now() - Duration::from_secs(10);
                    let mut on_battery = false;
                    let mut last_main_bg = false;
                    #[cfg(target_os = "android")]
                    let mut android_webview_tick: u32 = 0;
                    #[cfg(target_os = "android")]
                    let mut android_held_kick: f32 = 0.0;
                    #[cfg(target_os = "android")]
                    let mut android_held_snare: f32 = 0.0;

                    loop {
                        let now = Instant::now();
                        let dt = now.duration_since(last_tick).as_secs_f32();
                        last_tick = now;

                        // Auto-advance when current track finishes naturally
                        if st_loop.audio.take_finished() {
                            st_loop.advance_track(&app_loop, 0);
                        }

                        let cfg = st_loop.library.halo_config();

                        // Check power status & background/fullscreen avoidance every 350ms
                        if now.duration_since(last_env_check) >= Duration::from_millis(350) {
                            last_env_check = now;

                            #[cfg(desktop)]
                            {
                                on_battery = win_platform::is_on_battery();

                                let main_hwnd = app_loop
                                    .get_webview_window("main")
                                    .and_then(|w| window_hwnd_raw(&w));
                                let halo_hwnd = app_loop
                                    .get_webview_window("halo")
                                    .and_then(|w| window_hwnd_raw(&w));
                                let mut own = Vec::new();
                                if let Some(h) = main_hwnd {
                                    own.push(h);
                                }
                                if let Some(h) = halo_hwnd {
                                    own.push(h);
                                }

                                let fullscreen_suppressed =
                                    cfg.avoid_fullscreen && win_platform::is_fullscreen_app_active(&own);

                                let main_bg = main_hwnd
                                    .map(win_platform::is_main_window_backgrounded)
                                    .unwrap_or(false);

                                if !main_bg && last_main_bg {
                                    let mut ov = st_loop.manual_halo_override.lock();
                                    if *ov == Some(true) {
                                        *ov = None;
                                    }
                                }
                                last_main_bg = main_bg;

                                let is_playing = st_loop.audio.is_playing();
                                let manual = *st_loop.manual_halo_override.lock();
                                let should_show = if fullscreen_suppressed {
                                    false
                                } else if let Some(forced) = manual {
                                    forced
                                } else {
                                    cfg.enabled && cfg.auto_background && main_bg && is_playing
                                };

                                sync_halo_window_visibility(&app_loop, &st_loop, should_show, &cfg);

                                // Keep click-through edge halo cleanly above Windows taskbar even after
                                // the user clicks the taskbar or Start button (fixes intermittent taskbar clipping)
                                if should_show && !fullscreen_suppressed {
                                    if let Some(h) = halo_hwnd {
                                        win_platform::reassert_halo_topmost(h);
                                    }
                                }

                                let reason = if fullscreen_suppressed {
                                    Some("检测到全屏视频/游戏，已自动避让".to_string())
                                } else {
                                    None
                                };
                                let mut pb = st_loop.playback.lock();
                                pb.halo_active = st_loop.halo_visible_now.load(Ordering::Relaxed);
                                pb.halo_suppressed_reason = reason;
                            }

                            #[cfg(target_os = "android")]
                            {
                                on_battery = false;
                                let main_bg = android_bridge::is_app_backgrounded();
                                if !main_bg && last_main_bg {
                                    let mut ov = st_loop.manual_halo_override.lock();
                                    if *ov == Some(true) {
                                        *ov = None;
                                    }
                                }
                                last_main_bg = main_bg;

                                let has_perm = android_bridge::has_overlay_permission();
                                let is_playing = st_loop.audio.is_playing();
                                let manual = *st_loop.manual_halo_override.lock();
                                let should_show = if !has_perm {
                                    false
                                } else if let Some(forced) = manual {
                                    forced
                                } else {
                                    cfg.enabled && cfg.auto_background && main_bg && is_playing
                                };

                                sync_halo_window_visibility(&app_loop, &st_loop, should_show, &cfg);

                                let reason = if cfg.enabled && !has_perm {
                                    Some("需授予「悬浮窗权限」以在后台显示系统边缘光圈".to_string())
                                } else {
                                    None
                                };
                                let mut pb = st_loop.playback.lock();
                                pb.halo_active = android_bridge::is_halo_visible();
                                pb.halo_suppressed_reason = reason;
                            }
                        }

                        let fps_target: u32 = if cfg.adaptive_fps && on_battery { 30 } else { 60 };
                        let is_playing = st_loop.audio.is_playing();

                        let (spectrum, bass, mid, treble, energy, brightness, beat_kick, snare_snap) = {
                            if is_playing {
                                // Copy latest 2048 PCM samples in <1µs, then drop tap lock BEFORE running FFT
                                let mut pcm_window = [0.0f32; 2048];
                                let sr = {
                                    let tap = st_loop.pcm_tap.lock();
                                    tap.snapshot_latest(&mut pcm_window);
                                    tap.sample_rate()
                                };
                                let mut an = st_loop.analyzer.lock();
                                let sp = an.compute_from_window(&pcm_window, sr);
                                (
                                    sp,
                                    an.bass,
                                    an.mid,
                                    an.treble,
                                    an.energy,
                                    an.brightness,
                                    an.beat_kick,
                                    an.snare_snap,
                                )
                            } else {
                                let mut an = st_loop.analyzer.lock();
                                an.decay_when_paused();
                                (
                                    vec![0.0; lume_core::dsp::SPECTRUM_BINS],
                                    an.bass,
                                    an.mid,
                                    an.treble,
                                    an.energy,
                                    an.brightness,
                                    an.beat_kick,
                                    an.snare_snap,
                                )
                            }
                        };

                        let (active_colors, chorus_bloom, mood_id) = {
                            let mut ev = st_loop.color_evolver.lock();
                            let (cols, bloom) = ev.step(dt, energy, brightness, is_playing);
                            (cols, bloom, ev.current_mood())
                        };
                        let mood_meta = palette_by_mood(mood_id);

                        let telemetry = AudioTelemetry {
                            spectrum,
                            bass,
                            mid,
                            treble,
                            energy,
                            brightness,
                            chorus_bloom,
                            beat_kick,
                            snare_snap,
                            active_colors,
                            mood_id,
                            mood_label_en: mood_meta.label_en,
                            mood_label_zh: mood_meta.label_zh,
                            fps_target,
                            is_playing,
                            position_ms: st_loop.audio.position_ms(),
                            duration_ms: st_loop.audio.duration_ms(),
                        };

                        // Only emit to visible windows to preserve zero wasted background CPU
                        #[cfg(desktop)]
                        {
                            if let Some(main_win) = app_loop.get_webview_window("main") {
                                if main_win.is_visible().unwrap_or(false)
                                    && !main_win.is_minimized().unwrap_or(false)
                                {
                                    let _ = app_loop.emit_to("main", "lume://telemetry", &telemetry);
                                }
                            }
                            if st_loop.halo_visible_now.load(Ordering::Relaxed) {
                                // Dynamic hit-test for background corner toast close button:
                                // keeps 99.9% of the screen 100% click-through while letting the user
                                // hover & click the top-right × button immediately without stealing focus.
                                let want_click_through = match *st_loop.halo_toast_hit_rect.lock() {
                                    Some((l, t, r, b)) => !win_platform::cursor_in_rect(l, t, r, b),
                                    None => true,
                                };
                                let prev_ct = st_loop.halo_click_through_now.load(Ordering::Relaxed);
                                if want_click_through != prev_ct {
                                    if let Some(halo_win) = app_loop.get_webview_window("halo") {
                                        if let Some(hwnd) = window_hwnd_raw(&halo_win) {
                                            win_platform::set_halo_click_through(hwnd, want_click_through);
                                        }
                                        let _ = halo_win.set_ignore_cursor_events(want_click_through);
                                        st_loop.halo_click_through_now.store(want_click_through, Ordering::Relaxed);
                                    }
                                }
                                let _ = app_loop.emit_to("halo", "lume://telemetry", &telemetry);
                            }
                        }

                        #[cfg(target_os = "android")]
                        {
                            // Native OpenGL ES halo gets crisp 60Hz zero-JSON JNI float array directly
                            if android_bridge::is_halo_visible() {
                                android_bridge::push_telemetry(&telemetry, &cfg);
                            }
                            // WebView receives steady 30Hz IPC with peak-held beat impulses so Android JS
                            // bridge never queues up / lags behind the audio beat!
                            android_held_kick = android_held_kick.max(telemetry.beat_kick);
                            android_held_snare = android_held_snare.max(telemetry.snare_snap);
                            android_webview_tick = android_webview_tick.wrapping_add(1);
                            if !android_bridge::is_app_backgrounded() && (android_webview_tick % 2 == 0) {
                                let mut wv_tel = telemetry;
                                wv_tel.beat_kick = android_held_kick;
                                wv_tel.snare_snap = android_held_snare;
                                android_held_kick = 0.0;
                                android_held_snare = 0.0;
                                let _ = app_loop.emit_to("main", "lume://telemetry", &wv_tel);
                            }
                        }

                        let frame_ms = (1000 / fps_target.max(15)) as u64;
                        std::thread::sleep(Duration::from_millis(frame_ms));
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_platform_info,
            request_android_permissions,
            check_for_updates,
            open_external_url,
            scan_android_music,
            import_audio_bytes,
            import_cover_bytes,
            pull_from_lan_peer_cmd,
            get_library,
            get_palettes,
            import_paths,
            rescan_folders,
            remove_track,
            toggle_favorite,
            set_track_mood,
            get_track_cover_data,
            search_track_metadata,
            auto_enrich_track,
            auto_enrich_library,
            apply_online_candidate,
            set_track_cover_file,
            import_track_lyrics_file,
            update_track_lyrics_text,
            set_track_lyric_offset,
            auto_align_track_lyrics,
            update_track_info,
            embed_metadata_to_file,
            create_playlist,
            delete_playlist,
            add_to_playlist,
            remove_from_playlist,
            get_playback_state,
            play_track,
            toggle_play_pause,
            next_track,
            prev_track,
            seek_to,
            set_volume,
            set_playback_mode,
            get_monitors,
            get_audio_devices,
            set_audio_device,
            update_halo_config,
            toggle_halo_manual,
            enter_halo_now,
            set_halo_toast_hit_rect,
            hide_to_tray,
            show_main_window,
            get_sync_status,
            start_lan_sync,
            stop_lan_sync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running 乐棱");
}

#[cfg(desktop)]
fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let show = MenuItem::with_id(app, "show", "打开 乐棱 画布", true, None::<&str>)?;
    let halo = MenuItem::with_id(app, "toggle_halo", "切换屏幕声纹光圈 (Ctrl+Alt+L)", true, None::<&str>)?;
    let play = MenuItem::with_id(app, "play_pause", "播放 / 暂停", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "下一首", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    Menu::with_items(app, &[&show, &halo, &play, &next, &quit])
}

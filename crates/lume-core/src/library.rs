use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use parking_lot::RwLock;
use uuid::Uuid;
use walkdir::WalkDir;

use crate::metadata::{
    is_supported_audio, now_unix_secs, parse_lrc, save_cover_from_bytes, scan_track,
};
use crate::models::{
    HaloConfig, LibrarySnapshot, LyricLine, MoodId, PaletteColors, Playlist, Track, TrackSyncPatch,
};

/// Cross-platform pure-Rust library store with atomic persistence and cover cache.
pub struct LibraryStore {
    data_dir: PathBuf,
    db_path: PathBuf,
    cover_dir: PathBuf,
    synced_audio_dir: PathBuf,
    state: RwLock<LibrarySnapshot>,
}

impl LibraryStore {
    pub fn open(data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&data_dir);
        let cover_dir = data_dir.join("covers");
        let synced_audio_dir = data_dir.join("synced_audio");
        let _ = fs::create_dir_all(&cover_dir);
        let _ = fs::create_dir_all(&synced_audio_dir);
        let db_path = data_dir.join("library.json");

        let snapshot = fs::read_to_string(&db_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<LibrarySnapshot>(&raw).ok())
            .unwrap_or_default();

        Self {
            data_dir,
            db_path,
            cover_dir,
            synced_audio_dir,
            state: RwLock::new(snapshot),
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn cover_dir(&self) -> &Path {
        &self.cover_dir
    }

    pub fn synced_audio_dir(&self) -> &Path {
        &self.synced_audio_dir
    }

    pub fn cover_path(&self, track_id: &str) -> PathBuf {
        self.cover_dir.join(format!("{}.jpg", track_id))
    }

    pub fn snapshot(&self) -> LibrarySnapshot {
        self.state.read().clone()
    }

    pub fn get_track(&self, id: &str) -> Option<Track> {
        self.state
            .read()
            .tracks
            .iter()
            .find(|t| t.id == id)
            .cloned()
    }

    pub fn halo_config(&self) -> HaloConfig {
        self.state.read().halo_config.clone()
    }

    pub fn set_halo_config(&self, config: HaloConfig) {
        {
            let mut st = self.state.write();
            st.halo_config = config;
        }
        self.persist();
    }

    /// Imports individual files or directories recursively (non-copying path index).
    /// Returns newly added tracks.
    pub fn import_paths(&self, paths: &[PathBuf]) -> Vec<Track> {
        self.import_paths_detailed(paths).0
    }

    /// Imports individual files or directories and returns `(newly_added, all_matched_tracks)`
    /// so dropping an already-indexed track still resolves it for immediate playback.
    pub fn import_paths_detailed(&self, paths: &[PathBuf]) -> (Vec<Track>, Vec<Track>) {
        let existing_by_path: std::collections::HashMap<String, Track> = self
            .state
            .read()
            .tracks
            .iter()
            .map(|t| (t.file_path.to_lowercase(), t.clone()))
            .collect();

        let mut candidate_files: Vec<PathBuf> = Vec::new();
        let mut new_folders: Vec<String> = Vec::new();

        for p in paths {
            if p.is_dir() {
                new_folders.push(p.to_string_lossy().to_string());
                for entry in WalkDir::new(p).follow_links(true).into_iter().flatten() {
                    let ep = entry.path();
                    if ep.is_file() && is_supported_audio(ep) {
                        candidate_files.push(ep.to_path_buf());
                    }
                }
            } else if p.is_file() && is_supported_audio(p) {
                candidate_files.push(p.clone());
            }
        }

        let mut added = Vec::new();
        let mut matched = Vec::new();
        let mut seen_batch: HashSet<String> = existing_by_path.keys().cloned().collect();

        for file in candidate_files {
            let norm = file
                .canonicalize()
                .unwrap_or_else(|_| file.clone())
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_lowercase();
            if let Some(existing) = existing_by_path.get(&norm) {
                matched.push(existing.clone());
                continue;
            }
            if seen_batch.contains(&norm) {
                continue;
            }
            if let Ok(track) = scan_track(&file, &self.cover_dir) {
                seen_batch.insert(track.file_path.to_lowercase());
                matched.push(track.clone());
                added.push(track);
            }
        }

        if !added.is_empty() || !new_folders.is_empty() {
            {
                let mut st = self.state.write();
                st.tracks.extend(added.clone());
                for folder in new_folders {
                    if !st.watched_folders.iter().any(|f| f.eq_ignore_ascii_case(&folder)) {
                        st.watched_folders.push(folder);
                    }
                }
            }
            self.persist();
        }

        (added, matched)
    }

    pub fn rescan_watched_folders(&self) -> Vec<Track> {
        let folders: Vec<PathBuf> = self
            .state
            .read()
            .watched_folders
            .iter()
            .map(PathBuf::from)
            .filter(|p| p.exists())
            .collect();
        if folders.is_empty() {
            return Vec::new();
        }
        self.import_paths(&folders)
    }

    pub fn remove_track(&self, track_id: &str) -> bool {
        let removed = {
            let mut st = self.state.write();
            let before = st.tracks.len();
            st.tracks.retain(|t| t.id != track_id);
            for pl in &mut st.playlists {
                pl.track_ids.retain(|id| id != track_id);
            }
            st.tracks.len() < before
        };
        if removed {
            let _ = fs::remove_file(self.cover_path(track_id));
            self.persist();
        }
        removed
    }

    pub fn toggle_favorite(&self, track_id: &str) -> Option<Track> {
        let updated = {
            let mut st = self.state.write();
            let track = st.tracks.iter_mut().find(|t| t.id == track_id)?;
            track.favorite = !track.favorite;
            track.updated_at = now_unix_secs();
            track.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn set_track_palette_override(
        &self,
        track_id: &str,
        custom_mood: Option<MoodId>,
        custom_palette: Option<PaletteColors>,
    ) -> Option<Track> {
        let updated = {
            let mut st = self.state.write();
            let track = st.tracks.iter_mut().find(|t| t.id == track_id)?;
            track.custom_mood = custom_mood;
            track.custom_palette = custom_palette;
            track.updated_at = now_unix_secs();
            track.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn increment_play_count(&self, track_id: &str) {
        {
            let mut st = self.state.write();
            if let Some(track) = st.tracks.iter_mut().find(|t| t.id == track_id) {
                track.play_count += 1;
            }
        }
        self.persist();
    }

    pub fn update_track_info(
        &self,
        track_id: &str,
        title: Option<String>,
        artist: Option<String>,
        album: Option<String>,
    ) -> Option<Track> {
        let updated = {
            let mut st = self.state.write();
            let track = st.tracks.iter_mut().find(|t| t.id == track_id)?;
            if let Some(t) = title {
                if !t.trim().is_empty() {
                    track.title = t.trim().to_string();
                }
            }
            if let Some(a) = artist {
                if !a.trim().is_empty() {
                    track.artist = a.trim().to_string();
                }
            }
            if let Some(al) = album {
                if !al.trim().is_empty() {
                    track.album = al.trim().to_string();
                }
            }
            track.updated_at = now_unix_secs();
            track.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn apply_track_cover_bytes(
        &self,
        track_id: &str,
        bytes: &[u8],
    ) -> Result<Track, String> {
        let colors = save_cover_from_bytes(bytes, &self.cover_dir, track_id)?;
        let updated = {
            let mut st = self.state.write();
            let track = st
                .tracks
                .iter_mut()
                .find(|t| t.id == track_id)
                .ok_or_else(|| "找不到该曲目".to_string())?;
            track.has_cover = true;
            track.cover_colors = Some(colors);
            track.updated_at = now_unix_secs();
            track.clone()
        };
        self.persist();
        Ok(updated)
    }

    pub fn set_track_lyrics(&self, track_id: &str, lyrics: Vec<LyricLine>) -> Option<Track> {
        let updated = {
            let mut st = self.state.write();
            let track = st.tracks.iter_mut().find(|t| t.id == track_id)?;
            track.lyrics = lyrics;
            track.lyric_offset_ms = 0;
            track.updated_at = now_unix_secs();
            track.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn set_track_lyrics_raw(&self, track_id: &str, raw_lrc: &str) -> Option<Track> {
        let parsed = parse_lrc(raw_lrc);
        self.set_track_lyrics(track_id, parsed)
    }

    pub fn set_track_lyric_offset(&self, track_id: &str, offset_ms: i64) -> Option<Track> {
        let clamped = offset_ms.clamp(-30_000, 30_000);
        let updated = {
            let mut st = self.state.write();
            let track = st.tracks.iter_mut().find(|t| t.id == track_id)?;
            track.lyric_offset_ms = clamped;
            track.updated_at = now_unix_secs();
            track.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn mark_auto_enriched(&self, track_id: &str) {
        {
            let mut st = self.state.write();
            if let Some(track) = st.tracks.iter_mut().find(|t| t.id == track_id) {
                track.auto_enriched = true;
            }
        }
        self.persist();
    }

    pub fn set_track_waveform_peaks(&self, track_id: &str, peaks: Vec<f32>) -> Option<Track> {
        if peaks.is_empty() {
            return None;
        }
        let updated = {
            let mut st = self.state.write();
            let track = st.tracks.iter_mut().find(|t| t.id == track_id)?;
            track.waveform_peaks = peaks;
            track.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn tracks_needing_enrichment(&self, include_previously_attempted: bool) -> Vec<Track> {
        self.state
            .read()
            .tracks
            .iter()
            .filter(|t| {
                let missing = !t.has_cover || t.lyrics.is_empty();
                missing && (include_previously_attempted || !t.auto_enriched)
            })
            .cloned()
            .collect()
    }

    pub fn create_playlist(&self, name: String, description: String) -> Playlist {
        let now = now_unix_secs();
        let pl = Playlist {
            id: Uuid::new_v4().to_string(),
            name: name.trim().to_string(),
            description: description.trim().to_string(),
            track_ids: Vec::new(),
            created_at: now,
            updated_at: now,
        };
        {
            let mut st = self.state.write();
            st.playlists.push(pl.clone());
        }
        self.persist();
        pl
    }

    pub fn delete_playlist(&self, playlist_id: &str) -> bool {
        let removed = {
            let mut st = self.state.write();
            let before = st.playlists.len();
            st.playlists.retain(|p| p.id != playlist_id);
            st.playlists.len() < before
        };
        if removed {
            self.persist();
        }
        removed
    }

    pub fn add_track_to_playlist(&self, playlist_id: &str, track_id: &str) -> Option<Playlist> {
        let updated = {
            let mut st = self.state.write();
            let pl = st.playlists.iter_mut().find(|p| p.id == playlist_id)?;
            if !pl.track_ids.iter().any(|id| id == track_id) {
                pl.track_ids.push(track_id.to_string());
                pl.updated_at = now_unix_secs();
            }
            pl.clone()
        };
        self.persist();
        Some(updated)
    }

    pub fn remove_track_from_playlist(&self, playlist_id: &str, track_id: &str) -> Option<Playlist> {
        let updated = {
            let mut st = self.state.write();
            let pl = st.playlists.iter_mut().find(|p| p.id == playlist_id)?;
            pl.track_ids.retain(|id| id != track_id);
            pl.updated_at = now_unix_secs();
            pl.clone()
        };
        self.persist();
        Some(updated)
    }

    /// Bidirectional incremental LWW merge for favorites & custom track palettes (LAN Sync).
    pub fn merge_sync_patches(&self, patches: &[TrackSyncPatch]) -> usize {
        let mut applied = 0usize;
        {
            let mut st = self.state.write();
            for patch in patches {
                if let Some(track) = st.tracks.iter_mut().find(|t| t.id == patch.id) {
                    if patch.updated_at >= track.updated_at {
                        track.favorite = patch.favorite;
                        track.custom_mood = patch.custom_mood;
                        track.custom_palette = patch.custom_palette;
                        track.updated_at = patch.updated_at;
                        applied += 1;
                    }
                }
            }
        }
        if applied > 0 {
            self.persist();
        }
        applied
    }

    fn persist(&self) {
        let snapshot = self.state.read().clone();
        if let Ok(json) = serde_json::to_string_pretty(&snapshot) {
            let tmp = self.data_dir.join("library.json.tmp");
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, &self.db_path);
            }
        }
    }
}

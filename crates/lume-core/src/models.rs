use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PaletteColors {
    /// Deep ambient shadow / gallery ground (linear-friendly 0..1 RGB)
    pub primary: [f32; 3],
    /// Expressive mid-tone aura color (0..1 RGB)
    pub secondary: [f32; 3],
    /// Silk spectrum & climax highlight accent (0..1 RGB)
    pub accent: [f32; 3],
}

impl PaletteColors {
    pub fn lerp(&self, other: &Self, t: f32) -> Self {
        let t = t.clamp(0.0, 1.0);
        Self {
            primary: lerp3(self.primary, other.primary, t),
            secondary: lerp3(self.secondary, other.secondary, t),
            accent: lerp3(self.accent, other.accent, t),
        }
    }
}

#[inline]
pub fn lerp3(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MoodId {
    Nocturne,
    Amber,
    Velvet,
    Solaris,
    Verdant,
    Vermilion,
    Cobalt,
    Alabaster,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoodPalette {
    pub id: MoodId,
    pub label_en: String,
    pub label_zh: String,
    pub subtitle: String,
    pub primary_hex: String,
    pub secondary_hex: String,
    pub accent_hex: String,
    pub colors: PaletteColors,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AcousticProfile {
    /// Overall perceptual loudness/energy (0..1)
    pub energy: f32,
    /// Spectral centroid brightness (0..1, low=warm dark, high=airy/crisp)
    pub brightness: f32,
    /// Warm midrange richness (0..1)
    pub warmth: f32,
    /// Sub/bass energy ratio (0..1)
    pub bass_ratio: f32,
    /// Mid-band energy ratio (0..1)
    pub mid_ratio: f32,
    /// High-band energy ratio (0..1)
    pub high_ratio: f32,
    /// Rhythmic transient / percussive punch (0..1)
    pub percussiveness: f32,
    /// Estimated tempo feel in BPM
    pub estimated_bpm: f32,
    /// Primary mapped museum gallery mood
    pub mood_id: MoodId,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ColorMode {
    /// Curated museum mood palette driven by acoustic analysis
    Acoustic,
    /// Acoustic palette harmonized with embedded album artwork colors
    CoverBlend,
    /// User manually pinned palette/mood for the active track
    Manual,
}

impl Default for ColorMode {
    fn default() -> Self {
        Self::Acoustic
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translation: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre_tag: Option<String>,
    pub duration_ms: u64,
    pub format: String,
    pub has_cover: bool,
    pub cover_colors: Option<PaletteColors>,
    pub acoustic: Option<AcousticProfile>,
    pub favorite: bool,
    pub custom_mood: Option<MoodId>,
    pub custom_palette: Option<PaletteColors>,
    pub play_count: u32,
    pub added_at: u64,
    pub updated_at: u64,
    #[serde(default)]
    pub lyrics: Vec<LyricLine>,
    #[serde(default)]
    pub lyric_offset_ms: i64,
    #[serde(default)]
    pub auto_enriched: bool,
    /// Real whole-track 72-bar normalized RMS loudness contour (0.12..1.0)
    #[serde(default)]
    pub waveform_peaks: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnlineMatchCandidate {
    /// "netease" | "lrclib" | "itunes"
    pub source: String,
    pub source_label: String,
    pub remote_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: Option<u64>,
    pub cover_url: Option<String>,
    pub has_synced_lyrics: bool,
    pub lyrics_preview: Option<String>,
    /// Pre-fetched raw LRC if available directly from search response (e.g. LRCLIB)
    #[serde(default)]
    pub raw_lrc: Option<String>,
    #[serde(default)]
    pub raw_tlyric: Option<String>,
    pub score: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnrichOutcome {
    pub track_id: String,
    pub cover_updated: bool,
    pub lyrics_updated: bool,
    pub cover_source: Option<String>,
    pub lyrics_source: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricAlignOutcome {
    pub track: Track,
    pub offset_ms: i64,
    pub confidence: f32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub track_ids: Vec<String>,
    pub created_at: u64,
    pub updated_at: u64,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HaloStyle {
    /// Lush breathing fluid ambient aurora + prismatic silk spectrum ribbon
    Aurora,
    /// Crystalline caustics + corner RGB prism chromatic dispersion bursts
    Prism,
    /// Ultra-sleek 3–10px architectural hairline ambient laser ribbon
    Razor,
}

impl Default for HaloStyle {
    fn default() -> Self {
        Self::Aurora
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HaloConfig {
    /// Auto-show edge halo when playing and minimized / sent to background
    pub auto_background: bool,
    /// Master enable switch for background immersive mode
    pub enabled: bool,
    /// Visual intensity 0.05 (whisper-soft) .. 1.0 (vivid)
    pub intensity: f32,
    /// "primary" | "all" | specific monitor identifier
    pub monitor_mode: String,
    /// Auto-hide when fullscreen video or game is detected
    pub avoid_fullscreen: bool,
    /// Hide halo overlay from screen sharing / capture (WDA_EXCLUDEFROMCAPTURE)
    pub exclude_from_capture: bool,
    /// Show 3-second museum placard corner toast on track change
    pub show_track_toast: bool,
    /// Throttle FPS from 60 -> 30 automatically when running on battery
    pub adaptive_fps: bool,
    /// Color strategy
    pub color_mode: ColorMode,
    /// Automatically fetch missing cover art & synchronized lyrics online
    #[serde(default = "default_true")]
    pub auto_fetch_meta: bool,
    /// Perimeter halo visual style preset
    #[serde(default)]
    pub style: HaloStyle,
    /// Optional Windows work-area framing so bottom halo hugs cleanly above the taskbar
    #[serde(default)]
    pub avoid_taskbar: bool,
}

impl Default for HaloConfig {
    fn default() -> Self {
        Self {
            auto_background: true,
            enabled: true,
            intensity: 0.62,
            monitor_mode: "primary".to_string(),
            avoid_fullscreen: true,
            exclude_from_capture: true,
            show_track_toast: true,
            adaptive_fps: true,
            color_mode: ColorMode::Acoustic,
            auto_fetch_meta: true,
            style: HaloStyle::Aurora,
            avoid_taskbar: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackMode {
    Sequential,
    LoopOne,
    Shuffle,
}

impl Default for PlaybackMode {
    fn default() -> Self {
        Self::Sequential
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackState {
    pub current_track_id: Option<String>,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume: f32,
    pub playback_mode: PlaybackMode,
    pub queue: Vec<String>,
    pub halo_active: bool,
    pub halo_suppressed_reason: Option<String>,
}

impl Default for PlaybackState {
    fn default() -> Self {
        Self {
            current_track_id: None,
            is_playing: false,
            position_ms: 0,
            duration_ms: 0,
            volume: 0.82,
            playback_mode: PlaybackMode::Sequential,
            queue: Vec::new(),
            halo_active: false,
            halo_suppressed_reason: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioTelemetry {
    /// 64 perceptual logarithmic spectrum bins (0..1)
    pub spectrum: Vec<f32>,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
    pub energy: f32,
    pub brightness: f32,
    /// Smooth 0..1 verse-to-chorus bloom factor
    pub chorus_bloom: f32,
    /// Crisp Rust-detected low-frequency kick/beat impulse (0..1)
    #[serde(default)]
    pub beat_kick: f32,
    /// Crisp Rust-detected mid-high snare/percussion transient (0..1)
    #[serde(default)]
    pub snare_snap: f32,
    /// Active dynamically evolved 3-color gallery palette
    pub active_colors: PaletteColors,
    pub mood_id: MoodId,
    pub mood_label_en: String,
    pub mood_label_zh: String,
    pub fps_target: u32,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackToastEvent {
    pub track_id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub bpm: Option<u32>,
    #[serde(default)]
    pub cover_data: Option<String>,
    pub mood_label_en: String,
    pub mood_label_zh: String,
    pub accent_hex: String,
    pub secondary_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonitorInfo {
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncStatus {
    pub running: bool,
    pub url: String,
    pub qr_svg: String,
    pub port: u16,
    pub device_name: String,
    pub transferred_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanPullProgress {
    pub current: u32,
    pub total: u32,
    pub imported: u32,
    pub skipped: u32,
    pub failed: u32,
    pub current_title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanPullResult {
    pub total_remote: u32,
    pub imported: u32,
    pub skipped: u32,
    pub failed: u32,
    pub failed_titles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_notes: String,
    pub download_url: String,
    pub mirror_download_url: String,
    pub release_page_url: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackSyncPatch {
    pub id: String,
    pub favorite: bool,
    pub custom_mood: Option<MoodId>,
    pub custom_palette: Option<PaletteColors>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncManifest {
    pub protocol_version: u32,
    pub device_name: String,
    pub tracks: Vec<Track>,
    pub playlists: Vec<Playlist>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibrarySnapshot {
    pub version: u32,
    pub tracks: Vec<Track>,
    pub playlists: Vec<Playlist>,
    pub watched_folders: Vec<String>,
    pub halo_config: HaloConfig,
}

impl Default for LibrarySnapshot {
    fn default() -> Self {
        Self {
            version: 1,
            tracks: Vec::new(),
            playlists: Vec::new(),
            watched_folders: Vec::new(),
            halo_config: HaloConfig::default(),
        }
    }
}

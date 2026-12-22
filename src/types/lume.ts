export interface PaletteColors {
  primary: [number, number, number];
  secondary: [number, number, number];
  accent: [number, number, number];
}

export type MoodId =
  | "nocturne"
  | "amber"
  | "velvet"
  | "solaris"
  | "verdant"
  | "vermilion"
  | "cobalt"
  | "alabaster";

export interface MoodPalette {
  id: MoodId;
  label_en: string;
  label_zh: string;
  subtitle: string;
  primary_hex: string;
  secondary_hex: string;
  accent_hex: string;
  colors: PaletteColors;
}

export interface AcousticProfile {
  energy: number;
  brightness: number;
  warmth: number;
  bass_ratio: number;
  mid_ratio: number;
  high_ratio: number;
  percussiveness: number;
  estimated_bpm: number;
  mood_id: MoodId;
}

export type ColorMode = "acoustic" | "cover_blend" | "manual";
export type PlaybackMode = "sequential" | "loop_one" | "shuffle";
export type HaloStyle = "aurora" | "prism" | "razor";

export interface LyricLine {
  time_ms: number;
  text: string;
  translation?: string | null;
}

export interface Track {
  id: string;
  file_path: string;
  file_name: string;
  title: string;
  artist: string;
  album: string;
  genre_tag: string | null;
  duration_ms: number;
  format: string;
  has_cover: boolean;
  cover_colors: PaletteColors | null;
  acoustic: AcousticProfile | null;
  favorite: boolean;
  custom_mood: MoodId | null;
  custom_palette: PaletteColors | null;
  play_count: number;
  added_at: number;
  updated_at: number;
  lyrics: LyricLine[];
  lyric_offset_ms: number;
  auto_enriched: boolean;
  waveform_peaks?: number[];
}

export interface OnlineMatchCandidate {
  source: string;
  source_label: string;
  remote_id: string;
  title: string;
  artist: string;
  album: string;
  duration_ms: number | null;
  cover_url: string | null;
  has_synced_lyrics: boolean;
  lyrics_preview: string | null;
  raw_lrc?: string | null;
  raw_tlyric?: string | null;
  score: number;
}

export interface EnrichOutcome {
  track_id: string;
  cover_updated: boolean;
  lyrics_updated: boolean;
  cover_source: string | null;
  lyrics_source: string | null;
  message: string;
}

export interface LyricAlignOutcome {
  track: Track;
  offset_ms: number;
  confidence: number;
  message: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  track_ids: string[];
  created_at: number;
  updated_at: number;
}

export interface HaloConfig {
  auto_background: boolean;
  enabled: boolean;
  intensity: number;
  monitor_mode: string;
  avoid_fullscreen: boolean;
  exclude_from_capture: boolean;
  show_track_toast: boolean;
  adaptive_fps: boolean;
  color_mode: ColorMode;
  auto_fetch_meta: boolean;
  style?: HaloStyle;
  avoid_taskbar?: boolean;
}

export interface PlaybackState {
  current_track_id: string | null;
  is_playing: boolean;
  position_ms: number;
  duration_ms: number;
  volume: number;
  playback_mode: PlaybackMode;
  queue: string[];
  halo_active: boolean;
  halo_suppressed_reason: string | null;
}

export interface AudioTelemetry {
  spectrum: number[];
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  brightness: number;
  chorus_bloom: number;
  beat_kick?: number;
  snare_snap?: number;
  active_colors: PaletteColors;
  mood_id: MoodId;
  mood_label_en: string;
  mood_label_zh: string;
  fps_target: number;
  is_playing: boolean;
  position_ms: number;
  duration_ms: number;
}

export interface TrackToastEvent {
  track_id: string;
  title: string;
  artist: string;
  album?: string;
  bpm?: number | null;
  cover_data?: string | null;
  mood_label_en: string;
  mood_label_zh: string;
  accent_hex: string;
  secondary_hex: string;
}

export interface MonitorInfo {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  is_primary: boolean;
}

export interface AudioDeviceInfo {
  name: string;
  is_default: boolean;
  active: boolean;
}

export interface SyncStatus {
  running: boolean;
  url: string;
  qr_svg: string;
  port: number;
  device_name: string;
  transferred_count: number;
}

export interface LanPullProgress {
  current: number;
  total: number;
  imported: number;
  skipped: number;
  failed: number;
  current_title: string;
}

export interface LanPullResult {
  total_remote: number;
  imported: number;
  skipped: number;
  failed: number;
  failed_titles: string[];
}

export interface UpdateCheckResult {
  has_update: boolean;
  current_version: string;
  latest_version: string;
  release_notes: string;
  download_url: string;
  mirror_download_url: string;
  release_page_url: string;
  source: string;
}

export interface LibrarySnapshot {
  version: number;
  tracks: Track[];
  playlists: Playlist[];
  watched_folders: string[];
  halo_config: HaloConfig;
}

export interface PlatformInfo {
  os: string;
  is_mobile: boolean;
  overlay_permission: boolean;
  audio_permission: boolean;
}

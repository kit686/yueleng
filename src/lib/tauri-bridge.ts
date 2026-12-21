import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AudioDeviceInfo,
  AudioTelemetry,
  EnrichOutcome,
  HaloConfig,
  LibrarySnapshot,
  MonitorInfo,
  MoodId,
  MoodPalette,
  OnlineMatchCandidate,
  PaletteColors,
  PlaybackMode,
  PlaybackState,
  Playlist,
  SyncStatus,
  Track,
  TrackToastEvent,
} from "../types/lume";
import { DEFAULT_PALETTES } from "./palettes";

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const DEFAULT_HALO_CONFIG: HaloConfig = {
  auto_background: true,
  enabled: true,
  intensity: 0.68,
  monitor_mode: "primary",
  avoid_fullscreen: true,
  exclude_from_capture: true,
  show_track_toast: true,
  adaptive_fps: true,
  color_mode: "acoustic",
  auto_fetch_meta: true,
  style: "aurora",
};

export const DEFAULT_PLAYBACK_STATE: PlaybackState = {
  current_track_id: null,
  is_playing: false,
  position_ms: 0,
  duration_ms: 0,
  volume: 0.82,
  playback_mode: "sequential",
  queue: [],
  halo_active: false,
  halo_suppressed_reason: null,
};

export const api = {
  async getLibrary(): Promise<LibrarySnapshot> {
    if (!isTauriRuntime()) {
      return {
        version: 1,
        tracks: [],
        playlists: [],
        watched_folders: [],
        halo_config: DEFAULT_HALO_CONFIG,
      };
    }
    return invoke<LibrarySnapshot>("get_library");
  },

  async getPalettes(): Promise<MoodPalette[]> {
    if (!isTauriRuntime()) return DEFAULT_PALETTES;
    return invoke<MoodPalette[]>("get_palettes");
  },

  async pickAndImportFiles(): Promise<Track[]> {
    if (!isTauriRuntime()) return [];
    const selected = await open({
      multiple: true,
      title: "选择音频文件导入乐棱",
      filters: [
        {
          name: "音频文件",
          extensions: ["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus"],
        },
      ],
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return invoke<Track[]>("import_paths", { paths });
  },

  async pickAndImportFolder(): Promise<Track[]> {
    if (!isTauriRuntime()) return [];
    const selected = await open({
      directory: true,
      multiple: false,
      title: "选择本地音乐文件夹进行扫描索引",
    });
    if (!selected || Array.isArray(selected)) return [];
    return invoke<Track[]>("import_paths", { paths: [selected] });
  },

  async importPaths(paths: string[]): Promise<Track[]> {
    if (!isTauriRuntime() || paths.length === 0) return [];
    return invoke<Track[]>("import_paths", { paths });
  },

  async rescanFolders(): Promise<Track[]> {
    if (!isTauriRuntime()) return [];
    return invoke<Track[]>("rescan_folders");
  },

  async removeTrack(trackId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return invoke<boolean>("remove_track", { trackId });
  },

  async toggleFavorite(trackId: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track | null>("toggle_favorite", { trackId });
  },

  async setTrackMood(
    trackId: string,
    customMood: MoodId | null,
    customPalette: PaletteColors | null = null,
  ): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track | null>("set_track_mood", {
      trackId,
      customMood,
      customPalette,
    });
  },

  async getTrackCoverData(trackId: string): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return invoke<string | null>("get_track_cover_data", { trackId });
  },

  async searchTrackMetadata(trackId: string, query?: string): Promise<OnlineMatchCandidate[]> {
    if (!isTauriRuntime()) return [];
    return invoke<OnlineMatchCandidate[]>("search_track_metadata", {
      trackId,
      query: query?.trim() ? query.trim() : null,
    });
  },

  async autoEnrichTrack(trackId: string): Promise<EnrichOutcome> {
    if (!isTauriRuntime()) {
      return {
        track_id: trackId,
        cover_updated: false,
        lyrics_updated: false,
        cover_source: null,
        lyrics_source: null,
        message: "非桌面环境",
      };
    }
    return invoke<EnrichOutcome>("auto_enrich_track", { trackId });
  },

  async autoEnrichLibrary(): Promise<number> {
    if (!isTauriRuntime()) return 0;
    return invoke<number>("auto_enrich_library");
  },

  async applyOnlineCandidate(
    trackId: string,
    candidate: OnlineMatchCandidate,
    applyCover: boolean,
    applyLyrics: boolean,
    applyTags: boolean,
  ): Promise<EnrichOutcome> {
    if (!isTauriRuntime()) {
      return {
        track_id: trackId,
        cover_updated: false,
        lyrics_updated: false,
        cover_source: null,
        lyrics_source: null,
        message: "非桌面环境",
      };
    }
    return invoke<EnrichOutcome>("apply_online_candidate", {
      trackId,
      candidate,
      applyCover,
      applyLyrics,
      applyTags,
    });
  },

  async pickAndSetTrackCover(trackId: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    const selected = await open({
      multiple: false,
      title: "选择曲目封面图片",
      filters: [{ name: "图片文件", extensions: ["jpg", "jpeg", "png", "webp", "bmp"] }],
    });
    if (!selected || Array.isArray(selected)) return null;
    return invoke<Track>("set_track_cover_file", { trackId, imagePath: selected });
  },

  async setTrackCoverFile(trackId: string, imagePath: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track>("set_track_cover_file", { trackId, imagePath });
  },

  async pickAndImportLyrics(trackId: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    const selected = await open({
      multiple: false,
      title: "导入 LRC 歌词文件",
      filters: [{ name: "歌词文件", extensions: ["lrc", "txt"] }],
    });
    if (!selected || Array.isArray(selected)) return null;
    return invoke<Track>("import_track_lyrics_file", { trackId, lrcPath: selected });
  },

  async importTrackLyricsFile(trackId: string, lrcPath: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track>("import_track_lyrics_file", { trackId, lrcPath });
  },

  async updateTrackLyricsText(trackId: string, rawLrc: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track | null>("update_track_lyrics_text", { trackId, rawLrc });
  },

  async setTrackLyricOffset(trackId: string, offsetMs: number): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track | null>("set_track_lyric_offset", { trackId, offsetMs });
  },

  async autoAlignTrackLyrics(trackId: string): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track>("auto_align_track_lyrics", { trackId });
  },

  async updateTrackInfo(
    trackId: string,
    title: string,
    artist: string,
    album: string,
  ): Promise<Track | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Track | null>("update_track_info", { trackId, title, artist, album });
  },

  async embedMetadataToFile(trackId: string): Promise<string> {
    if (!isTauriRuntime()) return "非桌面环境";
    return invoke<string>("embed_metadata_to_file", { trackId });
  },

  async createPlaylist(name: string, description = ""): Promise<Playlist | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Playlist>("create_playlist", { name, description });
  },

  async deletePlaylist(playlistId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return invoke<boolean>("delete_playlist", { playlistId });
  },

  async addToPlaylist(playlistId: string, trackId: string): Promise<Playlist | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Playlist | null>("add_to_playlist", { playlistId, trackId });
  },

  async removeFromPlaylist(playlistId: string, trackId: string): Promise<Playlist | null> {
    if (!isTauriRuntime()) return null;
    return invoke<Playlist | null>("remove_from_playlist", { playlistId, trackId });
  },

  async getPlaybackState(): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("get_playback_state");
  },

  async playTrack(trackId: string, queue?: string[]): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("play_track", { trackId, queue: queue ?? null });
  },

  async togglePlayPause(): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("toggle_play_pause");
  },

  async nextTrack(): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("next_track");
  },

  async prevTrack(): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("prev_track");
  },

  async seekTo(positionMs: number): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("seek_to", { positionMs: Math.max(0, Math.round(positionMs)) });
  },

  async setVolume(volume: number): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("set_volume", { volume });
  },

  async setPlaybackMode(mode: PlaybackMode): Promise<PlaybackState> {
    if (!isTauriRuntime()) return DEFAULT_PLAYBACK_STATE;
    return invoke<PlaybackState>("set_playback_mode", { mode });
  },

  async getMonitors(): Promise<MonitorInfo[]> {
    if (!isTauriRuntime()) {
      return [{ id: "primary", name: "主显示器 (1920×1080)", x: 0, y: 0, width: 1920, height: 1080, is_primary: true }];
    }
    return invoke<MonitorInfo[]>("get_monitors");
  },

  async getAudioDevices(): Promise<AudioDeviceInfo[]> {
    if (!isTauriRuntime()) return [];
    return invoke<AudioDeviceInfo[]>("get_audio_devices");
  },

  async setAudioDevice(deviceName: string | null): Promise<AudioDeviceInfo[]> {
    if (!isTauriRuntime()) return [];
    return invoke<AudioDeviceInfo[]>("set_audio_device", { deviceName });
  },

  async updateHaloConfig(config: HaloConfig): Promise<HaloConfig> {
    if (!isTauriRuntime()) return config;
    return invoke<HaloConfig>("update_halo_config", { config });
  },

  async toggleHaloManual(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return invoke<boolean>("toggle_halo_manual");
  },

  async enterHaloNow(): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return invoke<boolean>("enter_halo_now");
  },

  async hideToTray(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("hide_to_tray");
  },

  async minimizeWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().minimize();
  },

  async toggleMaximizeWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().toggleMaximize();
  },

  async closeWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().close();
  },

  async getSyncStatus(): Promise<SyncStatus> {
    if (!isTauriRuntime()) {
      return {
        running: false,
        url: "",
        qr_svg: "",
        port: 0,
        device_name: "乐棱桌面端",
        transferred_count: 0,
      };
    }
    return invoke<SyncStatus>("get_sync_status");
  },

  async startLanSync(): Promise<SyncStatus> {
    if (!isTauriRuntime()) {
      return {
        running: false,
        url: "",
        qr_svg: "",
        port: 0,
        device_name: "乐棱桌面端",
        transferred_count: 0,
      };
    }
    return invoke<SyncStatus>("start_lan_sync");
  },

  async stopLanSync(): Promise<SyncStatus> {
    if (!isTauriRuntime()) {
      return {
        running: false,
        url: "",
        qr_svg: "",
        port: 0,
        device_name: "乐棱桌面端",
        transferred_count: 0,
      };
    }
    return invoke<SyncStatus>("stop_lan_sync");
  },

  onTelemetry(cb: (t: AudioTelemetry) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return listen<AudioTelemetry>("lume://telemetry", (e) => cb(e.payload));
  },

  onPlaybackState(cb: (s: PlaybackState) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return listen<PlaybackState>("lume://playback-state", (e) => cb(e.payload));
  },

  onLibraryUpdated(cb: (s: LibrarySnapshot) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return listen<LibrarySnapshot>("lume://library-updated", (e) => cb(e.payload));
  },

  onHaloConfig(cb: (c: HaloConfig) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return listen<HaloConfig>("lume://halo-config", (e) => cb(e.payload));
  },

  onTrackToast(cb: (t: TrackToastEvent) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return listen<TrackToastEvent>("lume://track-toast", (e) => cb(e.payload));
  },

  onHaloVisibility(cb: (visible: boolean) => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return listen<boolean>("lume://halo-visibility", (e) => cb(e.payload));
  },

  onDragDrop(handlers: {
    onEnter?: () => void;
    onLeave?: () => void;
    onDrop: (paths: string[]) => void;
  }): Promise<UnlistenFn> {
    if (!isTauriRuntime()) return Promise.resolve(() => {});
    return getCurrentWindow().onDragDropEvent((event) => {
      if (event.payload.type === "enter" || event.payload.type === "over") {
        handlers.onEnter?.();
      } else if (event.payload.type === "leave") {
        handlers.onLeave?.();
      } else if (event.payload.type === "drop") {
        handlers.onLeave?.();
        handlers.onDrop(event.payload.paths);
      }
    });
  },
};

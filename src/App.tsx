import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Disc3,
  Download,
  ExternalLink,
  EyeOff,
  FolderPlus,
  Library,
  Maximize2,
  Minimize2,
  Minus,
  PenLine,
  QrCode,
  SlidersHorizontal,
  Smartphone,
  Upload,
  X,
} from "lucide-react";
import { PrismMarkIcon } from "./components/BrandIcons";
import { GlassControls } from "./components/GlassControls";
import { LanSyncDrawer } from "./components/LanSyncDrawer";
import { LibraryDrawer } from "./components/LibraryDrawer";
import { LiquidTrackToast } from "./components/LiquidTrackToast";
import { LyricsStage } from "./components/LyricsStage";
import { MetadataStudioModal } from "./components/MetadataStudioModal";
import { NebulaParticles } from "./components/NebulaParticles";
import { PrismCanvasEngine, type PrismCanvasHandle } from "./components/PrismCanvasEngine";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { DEFAULT_PALETTES, INITIAL_COLORS, paletteForMood } from "./lib/palettes";
import { api, DEFAULT_HALO_CONFIG, DEFAULT_PLAYBACK_STATE, isTauriRuntime } from "./lib/tauri-bridge";
import { VISUAL_SPACES, type VisualSpaceId } from "./shaders/prismSpaces";
import type {
  AudioDeviceInfo,
  AudioTelemetry,
  HaloConfig,
  LanPullProgress,
  LanPullResult,
  MonitorInfo,
  MoodId,
  MoodPalette,
  PlaybackMode,
  PlaybackState,
  PlatformInfo,
  Playlist,
  SyncStatus,
  Track,
  TrackToastEvent,
  UpdateCheckResult,
} from "./types/lume";

type DrawerKind = "none" | "library" | "settings" | "sync";

function loadSavedSpace(): VisualSpaceId {
  try {
    const saved = window.localStorage.getItem("yueleng_visual_space");
    if (saved === "prism" || saved === "vinyl" || saved === "nebula" || saved === "monolith") {
      return saved;
    }
  } catch {
    // ignore storage restriction
  }
  return "prism";
}

function loadSavedShowLyrics(): boolean {
  try {
    const saved = window.localStorage.getItem("yueleng_show_lyrics");
    if (saved === "1") return true;
    if (saved === "0") return false;
  } catch {
    // ignore storage restriction
  }
  return loadSavedSpace() === "monolith";
}

export function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [watchedFolders, setWatchedFolders] = useState<string[]>([]);
  const [palettes, setPalettes] = useState<MoodPalette[]>(DEFAULT_PALETTES);
  const [haloConfig, setHaloConfig] = useState<HaloConfig>(DEFAULT_HALO_CONFIG);
  const [playback, setPlayback] = useState<PlaybackState>(DEFAULT_PLAYBACK_STATE);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<AudioDeviceInfo[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    running: false,
    url: "",
    qr_svg: "",
    port: 0,
    device_name: "乐棱桌面端",
    transferred_count: 0,
  });
  const [syncBusy, setSyncBusy] = useState(false);
  const [pullBusy, setPullBusy] = useState(false);
  const [pullProgress, setPullProgress] = useState<LanPullProgress | null>(null);
  const [pullResult, setPullResult] = useState<LanPullResult | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [stageHudVisible, setStageHudVisible] = useState(false);
  const stageHudTimerRef = useRef<number | null>(null);
  const [platform, setPlatform] = useState<PlatformInfo>({
    os: "windows",
    is_mobile: typeof window !== "undefined" && window.innerWidth <= 768,
    overlay_permission: true,
    audio_permission: true,
  });

  const [visualSpace, setVisualSpace] = useState<VisualSpaceId>(loadSavedSpace);
  const [zenMode, setZenMode] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<DrawerKind>("none");
  const [showLyrics, setShowLyrics] = useState<boolean>(loadSavedShowLyrics);
  const [vinylScrubPct, setVinylScrubPct] = useState<number | null>(null);
  const vinylDragRef = useRef<{ startX: number; dragging: boolean; moved: boolean }>({
    startX: 0,
    dragging: false,
    moved: false,
  });
  const [showMoodPopover, setShowMoodPopover] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const compassRef = useRef<HTMLElement | null>(null);
  const pillRefs = useRef<Partial<Record<VisualSpaceId, HTMLButtonElement | null>>>({});
  const [lensRect, setLensRect] = useState<{ left: number; width: number; ready: boolean }>({
    left: 5,
    width: 82,
    ready: false,
  });
  const [studioTarget, setStudioTarget] = useState<{
    trackId: string;
    tab: "match" | "cover" | "lyrics";
  } | null>(null);
  const [studioCoverUrl, setStudioCoverUrl] = useState<string | null>(null);
  const [matchingTrackId, setMatchingTrackId] = useState<string | null>(null);
  const [batchEnriching, setBatchEnriching] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [importingNotice, setImportingNotice] = useState<string | null>(null);
  const [stageToast, setStageToast] = useState<TrackToastEvent | null>(null);
  const [stageToastVisible, setStageToastVisible] = useState(false);
  const [stageToastKey, setStageToastKey] = useState(0);
  const stageToastTimerRef = useRef<number | null>(null);
  const haloConfigRef = useRef<HaloConfig>(DEFAULT_HALO_CONFIG);
  haloConfigRef.current = haloConfig;

  // Live reactive UI metrics sampled at gentle ~15Hz while WebGL runs at 60Hz via ref
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [bands, setBands] = useState({ bass: 0.08, mid: 0.06, treble: 0.05 });
  const [activeMoodLabel, setActiveMoodLabel] = useState({ en: "NOCTURNE", zh: "夜曲" });

  const prismEngineRef = useRef<PrismCanvasHandle | null>(null);

  const telemetryRef = useRef<AudioTelemetry>({
    spectrum: new Array(64).fill(0),
    bass: 0.08,
    mid: 0.06,
    treble: 0.05,
    energy: 0.1,
    brightness: 0.45,
    chorus_bloom: 0.15,
    active_colors: INITIAL_COLORS,
    mood_id: "nocturne",
    mood_label_en: "NOCTURNE",
    mood_label_zh: "夜曲",
    fps_target: 60,
    is_playing: false,
    position_ms: 0,
    duration_ms: 0,
  });

  // Featured stage track: currently playing track, or first library track resting on stage
  const currentTrack = useMemo(() => {
    if (playback.current_track_id) {
      const found = tracks.find((t) => t.id === playback.current_track_id);
      if (found) return found;
    }
    return tracks[0] ?? null;
  }, [tracks, playback.current_track_id]);

  const currentTrackRef = useRef<Track | null>(null);
  currentTrackRef.current = currentTrack;

  const studioTrack = useMemo(
    () => (studioTarget ? tracks.find((t) => t.id === studioTarget.trackId) ?? null : null),
    [tracks, studioTarget],
  );

  const showNotice = useCallback((msg: string, ms = 3000) => {
    setImportingNotice(msg);
    window.setTimeout(() => {
      setImportingNotice((prev) => (prev === msg ? null : prev));
    }, ms);
  }, []);

  const revealStageHud = useCallback((holdMs = 3000) => {
    setStageHudVisible(true);
    if (stageHudTimerRef.current !== null) {
      window.clearTimeout(stageHudTimerRef.current);
    }
    stageHudTimerRef.current = window.setTimeout(() => {
      setStageHudVisible(false);
      stageHudTimerRef.current = null;
    }, holdMs);
  }, []);

  const dismissStageToast = useCallback(() => {
    if (stageToastTimerRef.current !== null) {
      window.clearTimeout(stageToastTimerRef.current);
      stageToastTimerRef.current = null;
    }
    setStageToastVisible(false);
  }, []);

  const handleCheckForUpdates = useCallback(
    async (silent = false) => {
      if (!silent) setCheckingUpdate(true);
      try {
        const res = await api.checkForUpdates();
        setUpdateInfo(res);
        if (res.has_update) {
          if (!silent) setShowUpdateModal(true);
        } else if (!silent) {
          showNotice(`当前已是最新版本 v${res.current_version}`, 2800);
        }
      } catch (err) {
        if (!silent) {
          showNotice(typeof err === "string" ? err : "检查更新失败，请检查网络连接", 3200);
        }
      } finally {
        if (!silent) setCheckingUpdate(false);
      }
    },
    [showNotice],
  );

  const toggleLyrics = useCallback(() => {
    setShowLyrics((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("yueleng_show_lyrics", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const switchSpace = useCallback((next: VisualSpaceId) => {
    setVisualSpace(next);
    setShowMoodPopover(false);
    try {
      window.localStorage.setItem("yueleng_visual_space", next);
    } catch {
      // ignore
    }
  }, []);

  // Measure active space tab so the Liquid Mercury Lens glides smoothly with spring physics!
  useEffect(() => {
    const syncLens = () => {
      const btn = pillRefs.current[visualSpace];
      if (!btn) return;
      setLensRect({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
      });
    };
    syncLens();
    const nav = compassRef.current;
    if (!nav) return;
    const ro = new ResizeObserver(syncLens);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [visualSpace]);

  const lastCssColorsRef = useRef({ acc: "", sec: "" });
  const applyCssColors = useCallback((tel: AudioTelemetry) => {
    // Quantize to step-4 RGB so :root CSS vars only mutate on visible palette shifts (zero style-recalc churn)
    const q = (v: number) => Math.round((v * 255) / 4) * 4;
    const acc = tel.active_colors.accent.map(q).join(", ");
    const sec = tel.active_colors.secondary.map(q).join(", ");
    if (acc === lastCssColorsRef.current.acc && sec === lastCssColorsRef.current.sec) {
      return;
    }
    lastCssColorsRef.current = { acc, sec };
    const root = document.documentElement;
    root.style.setProperty("--accent-rgb", acc);
    root.style.setProperty("--secondary-rgb", sec);
  }, []);

  const mergeTracksLocally = useCallback((incoming: Track[]) => {
    if (incoming.length === 0) return;
    setTracks((prev) => {
      const byId = new Map<string, Track>();
      for (const t of prev) byId.set(t.id, t);
      for (const t of incoming) byId.set(t.id, t);
      const next = prev.map((t) => byId.get(t.id) ?? t);
      const existingIds = new Set(prev.map((t) => t.id));
      for (const t of incoming) {
        if (!existingIds.has(t.id)) {
          existingIds.add(t.id);
          next.push(t);
        }
      }
      return next;
    });
  }, []);

  const syncLibraryFromBackend = useCallback(async () => {
    try {
      const snap = await api.getLibrary();
      setTracks(snap.tracks);
      setPlaylists(snap.playlists);
      setWatchedFolders(snap.watched_folders);
      setHaloConfig(snap.halo_config);
      return snap;
    } catch {
      return null;
    }
  }, []);

  const safePlayTrack = useCallback(
    async (trackId: string, queue?: string[]) => {
      try {
        const next = await api.playTrack(trackId, queue);
        setPlayback(next);
        setPositionMs(next.position_ms);
        if (next.duration_ms > 0) setDurationMs(next.duration_ms);
        prismEngineRef.current?.triggerTransition();
      } catch (err) {
        const msg = typeof err === "string" ? err : err instanceof Error ? err.message : "播放失败";
        showNotice(`播放失败：${msg}`, 4000);
      }
    },
    [showNotice],
  );

  // Bootstrap state and subscribe to Rust telemetry/events (StrictMode-safe cleanup)
  useEffect(() => {
    let disposed = false;
    const unsubs: (() => void)[] = [];
    let lastUiSync = 0;

    const register = async (p: Promise<() => void>) => {
      const fn = await p;
      if (disposed) fn();
      else unsubs.push(fn);
    };

    (async () => {
      const [lib, pals, pb, mons, devs, sync, plat, winMax] = await Promise.all([
        api.getLibrary(),
        api.getPalettes(),
        api.getPlaybackState(),
        api.getMonitors(),
        api.getAudioDevices(),
        api.getSyncStatus(),
        api.getPlatformInfo(),
        api.isWindowMaximized(),
      ]);
      if (disposed) return;

      setPlatform(plat);
      setIsWindowMaximized(winMax);
      setTracks(lib.tracks);
      setPlaylists(lib.playlists);
      setWatchedFolders(lib.watched_folders);
      setHaloConfig(lib.halo_config);
      setPalettes(pals);
      setPlayback(pb);
      setPositionMs(pb.position_ms);
      setDurationMs(pb.duration_ms || lib.tracks[0]?.duration_ms || 0);
      setMonitors(mons);
      setAudioDevices(devs);
      setSyncStatus(sync);

      if (!pb.current_track_id && lib.tracks[0]) {
        const restMood = lib.tracks[0].custom_mood ?? lib.tracks[0].acoustic?.mood_id ?? "nocturne";
        const restPal = paletteForMood(restMood);
        telemetryRef.current = {
          ...telemetryRef.current,
          active_colors: restPal.colors,
          mood_id: restPal.id,
          mood_label_en: restPal.label_en,
          mood_label_zh: restPal.label_zh,
        };
        applyCssColors(telemetryRef.current);

        if (
          lib.halo_config.auto_fetch_meta &&
          !lib.tracks[0].auto_enriched &&
          (!lib.tracks[0].has_cover || lib.tracks[0].lyrics.length === 0)
        ) {
          api.autoEnrichTrack(lib.tracks[0].id).then((res) => {
            if (res.cover_updated || res.lyrics_updated) {
              showNotice(res.message, 3200);
            }
          });
        }
      }

      await register(
        api.onTelemetry((tel) => {
          telemetryRef.current = tel;
          const now = performance.now();
          if (now - lastUiSync > 165) {
            lastUiSync = now;
            applyCssColors(tel);
            setPositionMs(tel.position_ms);
            if (tel.duration_ms > 0) setDurationMs(tel.duration_ms);
            setBands((prev) =>
              Math.abs(prev.bass - tel.bass) < 0.03 &&
              Math.abs(prev.mid - tel.mid) < 0.03 &&
              Math.abs(prev.treble - tel.treble) < 0.03
                ? prev
                : { bass: tel.bass, mid: tel.mid, treble: tel.treble },
            );
            setPlayback((prev) =>
              prev.is_playing === tel.is_playing ? prev : { ...prev, is_playing: tel.is_playing },
            );
            setActiveMoodLabel((prev) =>
              prev.en === tel.mood_label_en ? prev : { en: tel.mood_label_en, zh: tel.mood_label_zh },
            );
          }
        }),
      );

      await register(
        api.onPlaybackState((pbState) => {
          setPlayback(pbState);
          setPositionMs(pbState.position_ms);
          if (pbState.duration_ms > 0) setDurationMs(pbState.duration_ms);
        }),
      );

      await register(
        api.onLibraryUpdated((snap) => {
          setTracks(snap.tracks);
          setPlaylists(snap.playlists);
          setWatchedFolders(snap.watched_folders);
          setHaloConfig(snap.halo_config);
        }),
      );

      await register(api.onHaloConfig((cfg) => setHaloConfig(cfg)));

      await register(
        api.onHaloVisibility((vis) => {
          setPlayback((prev) => ({ ...prev, halo_active: vis }));
        }),
      );

      await register(
        api.onSyncProgress((prog) => {
          setPullProgress(prog);
        }),
      );

      await register(
        api.onWindowResized((maximized) => {
          setIsWindowMaximized(maximized);
        }),
      );

      await register(
        api.onTrackToast((ev) => {
          if (!haloConfigRef.current.show_track_toast) return;
          setStageToast(ev);
          setStageToastKey((k) => k + 1);
          setStageToastVisible(true);
          if (stageToastTimerRef.current) window.clearTimeout(stageToastTimerRef.current);
          stageToastTimerRef.current = window.setTimeout(() => {
            setStageToastVisible(false);
          }, 3500);
        }),
      );

      await register(
        api.onDragDrop({
          onEnter: () => setIsDraggingOver(true),
          onLeave: () => setIsDraggingOver(false),
          onDrop: async (paths) => {
            setIsDraggingOver(false);
            if (!paths.length) return;

            const active = currentTrackRef.current;
            const imgExts = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
            const imagePaths = paths.filter((p) => imgExts.some((e) => p.toLowerCase().endsWith(e)));
            const lrcPaths = paths.filter((p) => p.toLowerCase().endsWith(".lrc"));
            const audioPaths = paths.filter(
              (p) => !imagePaths.includes(p) && !lrcPaths.includes(p),
            );

            if (imagePaths.length > 0 && audioPaths.length === 0 && active) {
              try {
                await api.setTrackCoverFile(active.id, imagePaths[0]);
                showNotice(`已为「${active.title}」更换封面并重构光学折射`, 2800);
              } catch (err) {
                showNotice(`更换封面失败：${typeof err === "string" ? err : "请重试"}`, 3400);
              }
              return;
            }

            if (lrcPaths.length > 0 && audioPaths.length === 0 && active) {
              try {
                const updated = await api.importTrackLyricsFile(active.id, lrcPaths[0]);
                if (updated) {
                  setShowLyrics(true);
                  showNotice(`已为「${active.title}」载入 ${updated.lyrics.length} 行时间轴歌词`, 2800);
                }
              } catch (err) {
                showNotice(`导入歌词失败：${typeof err === "string" ? err : "请重试"}`, 3400);
              }
              return;
            }

            setImportingNotice("正在解析音频声学特征并自动匹配封面歌词…");
            try {
              const matched = await api.importPaths(audioPaths.length > 0 ? audioPaths : paths);
              if (matched.length > 0) {
                mergeTracksLocally(matched);
                setActiveDrawer("none");
                setStudioTarget(null);
                showNotice(`已载入 ${matched.length} 首曲目`, 2600);
                await safePlayTrack(matched[0].id);
                void syncLibraryFromBackend();
              } else {
                showNotice("未发现支持的音频格式（支持 MP3 / FLAC / WAV / M4A / OGG）", 3200);
              }
            } catch (err) {
              const msg = typeof err === "string" ? err : "导入失败";
              showNotice(`导入失败：${msg}`, 3600);
            }
          },
        }),
      );
    })();

    return () => {
      disposed = true;
      unsubs.forEach((fn) => fn());
      if (stageToastTimerRef.current) window.clearTimeout(stageToastTimerRef.current);
      if (stageHudTimerRef.current) window.clearTimeout(stageHudTimerRef.current);
    };
  }, [applyCssColors, mergeTracksLocally, safePlayTrack, showNotice, syncLibraryFromBackend]);

  // Self-heal tracks list if playback switches to a newly imported/synced track before the library event lands
  useEffect(() => {
    if (!playback.current_track_id) return;
    if (tracks.some((t) => t.id === playback.current_track_id)) return;
    void syncLibraryFromBackend();
  }, [playback.current_track_id, tracks, syncLibraryFromBackend]);

  // Silent China-friendly update check 4 seconds after launch
  useEffect(() => {
    const id = window.setTimeout(() => {
      handleCheckForUpdates(true);
    }, 4000);
    return () => window.clearTimeout(id);
  }, [handleCheckForUpdates]);

  // In browser dev preview (non-Tauri), mirror narrow mobile viewports dynamically
  useEffect(() => {
    if (isTauriRuntime()) return;
    const mq = window.matchMedia("(max-width: 768px)");
    const syncNarrow = () => {
      setPlatform((prev) =>
        prev.is_mobile === mq.matches
          ? prev
          : { ...prev, os: mq.matches ? "android" : "windows", is_mobile: mq.matches },
      );
    };
    syncNarrow();
    mq.addEventListener("change", syncNarrow);
    return () => mq.removeEventListener("change", syncNarrow);
  }, []);

  // Auto-hide stage HUD cleanly whenever entering Zen mode so screen starts 100% pure
  useEffect(() => {
    if (zenMode) {
      setStageHudVisible(false);
      if (stageHudTimerRef.current !== null) {
        window.clearTimeout(stageHudTimerRef.current);
        stageHudTimerRef.current = null;
      }
    }
  }, [zenMode]);

  // Refresh Android permission status whenever returning from system Settings
  useEffect(() => {
    const refreshPlatform = () => {
      if (document.visibilityState === "hidden") return;
      api.getPlatformInfo().then(setPlatform).catch(() => {});
    };
    window.addEventListener("focus", refreshPlatform);
    document.addEventListener("visibilitychange", refreshPlatform);
    return () => {
      window.removeEventListener("focus", refreshPlatform);
      document.removeEventListener("visibilitychange", refreshPlatform);
    };
  }, []);

  // Load album art lazily whenever featured track changes or its cover updates
  useEffect(() => {
    let alive = true;
    if (!currentTrack || !currentTrack.has_cover) {
      setCoverUrl(null);
      return;
    }
    api.getTrackCoverData(currentTrack.id).then((url) => {
      if (alive) setCoverUrl(url);
    });
    return () => {
      alive = false;
    };
  }, [currentTrack?.id, currentTrack?.has_cover, currentTrack?.updated_at]);

  // Load album art for studio modal when targeting a different track
  useEffect(() => {
    let alive = true;
    if (!studioTrack) {
      setStudioCoverUrl(null);
      return;
    }
    if (studioTrack.id === currentTrack?.id) {
      setStudioCoverUrl(coverUrl);
      return;
    }
    if (!studioTrack.has_cover) {
      setStudioCoverUrl(null);
      return;
    }
    api.getTrackCoverData(studioTrack.id).then((url) => {
      if (alive) setStudioCoverUrl(url);
    });
    return () => {
      alive = false;
    };
  }, [studioTrack?.id, studioTrack?.has_cover, studioTrack?.updated_at, currentTrack?.id, coverUrl]);

  const handleAutoMatchTrack = useCallback(
    async (trackId: string) => {
      setMatchingTrackId(trackId);
      try {
        const res = await api.autoEnrichTrack(trackId);
        if (res.cover_updated || res.lyrics_updated) {
          showNotice(res.message, 2800);
        } else {
          showNotice("未搜到匹配资源，可点「手动」改关键词", 2400);
        }
      } catch {
        showNotice("联网搜索暂不可用", 2400);
      } finally {
        setMatchingTrackId(null);
      }
    },
    [showNotice],
  );

  const handleBatchEnrichLibrary = useCallback(async () => {
    if (batchEnriching) return;
    setBatchEnriching(true);
    setImportingNotice("正在为曲库批量匹配高清封面与同步歌词…");
    try {
      const count = await api.autoEnrichLibrary();
      showNotice(count > 0 ? `已为 ${count} 首曲目补全封面或歌词` : "曲库内曲目已尽量补全完毕", 3200);
    } catch {
      showNotice("批量匹配失败，请检查网络连接", 3200);
    } finally {
      setBatchEnriching(false);
    }
  }, [batchEnriching, showNotice]);

  // Keyboard shortcuts (Space, 1-4 spaces, F zen cinema, L lyrics, Alt+Arrows, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.code === "Space") {
        e.preventDefault();
        api.togglePlayPause();
      } else if (e.key === "1") {
        switchSpace("prism");
      } else if (e.key === "2") {
        switchSpace("vinyl");
      } else if (e.key === "3") {
        switchSpace("nebula");
      } else if (e.key === "4") {
        switchSpace("monolith");
      } else if (e.key === "f" || e.key === "F") {
        setZenMode((v) => !v);
      } else if (e.key === "l" || e.key === "L") {
        toggleLyrics();
      } else if (e.code === "ArrowRight" && e.altKey) {
        api.nextTrack();
      } else if (e.code === "ArrowLeft" && e.altKey) {
        api.prevTrack();
      } else if (e.code === "Escape") {
        if (studioTarget) setStudioTarget(null);
        else if (activeDrawer !== "none") setActiveDrawer("none");
        else if (zenMode) setZenMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [studioTarget, activeDrawer, zenMode, switchSpace, toggleLyrics]);

  useEffect(() => {
    if (activeDrawer !== "sync" || !syncStatus.running) return;
    const id = window.setInterval(async () => {
      setSyncStatus(await api.getSyncStatus());
    }, 2200);
    return () => window.clearInterval(id);
  }, [activeDrawer, syncStatus.running]);

  const handleImportFiles = async () => {
    setImportingNotice("正在读取音频与分析全曲声学色板…");
    try {
      const matched = await api.pickAndImportFiles(platform.is_mobile);
      if (matched.length > 0) {
        mergeTracksLocally(matched);
        setActiveDrawer("none");
        setStudioTarget(null);
        showNotice(`已载入 ${matched.length} 首曲目`, 2400);
        await safePlayTrack(matched[0].id);
        void syncLibraryFromBackend();
      } else {
        setImportingNotice(null);
      }
    } catch (err) {
      showNotice(typeof err === "string" ? err : "导入音频失败", 3400);
    }
  };

  const handleScanAndroidMusic = async () => {
    setImportingNotice("正在扫描手机本地音乐目录…");
    try {
      const matched = await api.scanAndroidMusic();
      if (matched.length > 0) {
        mergeTracksLocally(matched);
        showNotice(`已扫描载入 ${matched.length} 首手机曲目`, 2800);
        if (!playback.current_track_id) {
          setActiveDrawer("none");
          await safePlayTrack(matched[0].id);
        }
        void syncLibraryFromBackend();
      } else {
        showNotice("常见音乐目录暂未发现音频，可点「导入音频」手动选择", 3400);
      }
    } catch (err) {
      showNotice(typeof err === "string" ? err : "扫描手机音乐失败", 3600);
    }
  };

  const handlePullFromLanPeer = async (peerUrl: string) => {
    setPullBusy(true);
    setPullProgress(null);
    setPullResult(null);
    setImportingNotice("正在通过局域网拉取电脑版曲库…");
    try {
      const res = await api.pullFromLanPeer(peerUrl);
      setPullResult(res);
      void syncLibraryFromBackend();
      if (res.failed > 0) {
        showNotice(
          `同步完成：新增 ${res.imported} 首，已存在 ${res.skipped} 首，${res.failed} 首待重试`,
          4200,
        );
      } else if (res.imported > 0) {
        showNotice(`已无损同步 ${res.imported} 首新曲目（共校验 ${res.total_remote} 首）`, 3400);
      } else {
        showNotice(`曲库已与电脑端完全一致（共 ${res.total_remote} 首）`, 3000);
      }
    } catch (err) {
      showNotice(typeof err === "string" ? err : "局域网连接失败，请确认同一 Wi-Fi 与地址", 4000);
    } finally {
      setPullBusy(false);
      setPullProgress(null);
    }
  };

  const handleRequestOverlayPermission = async () => {
    await api.requestAndroidPermissions("overlay");
    showNotice("请在系统设置中开启「乐棱」的悬浮窗权限后返回", 3800);
  };

  const handleEnterHalo = async () => {
    if (platform.is_mobile && !platform.overlay_permission) {
      await handleRequestOverlayPermission();
      return;
    }
    const ok = await api.enterHaloNow();
    if (platform.is_mobile) {
      showNotice(ok ? "系统边缘光圈已点亮，切回桌面即可体验" : "请先授予悬浮窗权限", 3200);
    }
  };

  const handleImportFolder = async () => {
    setImportingNotice("正在扫描文件夹并建立声学情绪画像…");
    const matched = await api.pickAndImportFolder();
    if (matched.length > 0) {
      mergeTracksLocally(matched);
      showNotice(`已扫描入库 ${matched.length} 首曲目`, 2600);
      if (!playback.current_track_id) {
        setActiveDrawer("none");
        await safePlayTrack(matched[0].id);
      }
      void syncLibraryFromBackend();
    } else {
      setImportingNotice(null);
    }
  };

  const handleCycleMode = () => {
    const order: PlaybackMode[] = ["sequential", "loop_one", "shuffle"];
    const idx = order.indexOf(playback.playback_mode);
    api.setPlaybackMode(order[(idx + 1) % order.length]);
  };

  const handleStartSync = async () => {
    setSyncBusy(true);
    try {
      setSyncStatus(await api.startLanSync());
    } finally {
      setSyncBusy(false);
    }
  };

  const handleStopSync = async () => {
    setSyncBusy(true);
    try {
      setSyncStatus(await api.stopLanSync());
    } finally {
      setSyncBusy(false);
    }
  };

  // Click anywhere on open stage canvas to emit an interactive prismatic shockwave ripple
  // AND tap-to-reveal auto-hiding floating HUD pills (退出纯享 / 词与封面)!
  const handleStageClick = (e: React.MouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (showMoodPopover && !el.closest(".mood-popover-anchor")) {
      setShowMoodPopover(false);
    }
    if (
      el.closest(
        "button, input, textarea, select, a, .glass-drawer, .studio-modal, .update-modal, .transport-glass, .mood-glass-popover, .liquid-track-toast",
      )
    ) {
      return;
    }
    if (!el.closest(".vinyl-3d-stage-zone")) {
      prismEngineRef.current?.triggerRipple(e.clientX, e.clientY);
    }
    if (stageHudVisible) {
      setStageHudVisible(false);
      if (stageHudTimerRef.current !== null) {
        window.clearTimeout(stageHudTimerRef.current);
        stageHudTimerRef.current = null;
      }
    } else {
      revealStageHud(3200);
    }
  };

  const trackSeed = useMemo(() => {
    if (!currentTrack) return 1.0;
    return Array.from(currentTrack.id).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) * 0.013;
  }, [currentTrack?.id]);

  const displayedMood = useMemo(() => {
    if (currentTrack) {
      const id = currentTrack.custom_mood ?? currentTrack.acoustic?.mood_id;
      if (id) {
        const p = paletteForMood(id);
        return { id: p.id, en: p.label_en, zh: p.label_zh, subtitle: p.subtitle };
      }
    }
    return { id: "nocturne" as MoodId, en: activeMoodLabel.en, zh: activeMoodLabel.zh, subtitle: "" };
  }, [currentTrack, activeMoodLabel]);

  // Shared Restrained Exhibition Gallery Placard — maximum breathing room, expandable Liquid Glass mood palette!
  const renderPlacard = (compactCover = false) => {
    if (!currentTrack) return null;
    const energyPct = Math.round(Math.min(1, (bands.bass * 0.55 + bands.mid * 0.3 + bands.treble * 0.15)) * 100);
    return (
      <div key={currentTrack.id} className="exhibition-placard stage-track-enter">
        <div className="placard-meta-row">
          <div className="mood-popover-anchor">
            <button
              className={`mood-tag ${showMoodPopover ? "open" : ""}`}
              onClick={() => setShowMoodPopover((v) => !v)}
              title="点击展开折射色域策展板"
            >
              <span className="mood-dot" />
              <span>
                {displayedMood.en} · {displayedMood.zh}
              </span>
              <span className="mood-live-bars" aria-hidden="true">
                <i style={{ height: `${Math.max(24, Math.min(100, Math.round(bands.bass * 125)))}%` }} />
                <i style={{ height: `${Math.max(24, Math.min(100, Math.round(bands.mid * 130)))}%` }} />
                <i style={{ height: `${Math.max(24, Math.min(100, Math.round(bands.treble * 140)))}%` }} />
              </span>
            </button>

            {showMoodPopover && (
              <div className="mood-glass-popover" role="dialog" aria-label="快速切换折射色域">
                <div className="mood-popover-head">
                  <span>折射色域 · {displayedMood.subtitle || "声学策展"}</span>
                  {currentTrack.custom_mood && (
                    <button
                      className="strip-reset"
                      onClick={() => {
                        api.setTrackMood(currentTrack.id, null, null);
                        setShowMoodPopover(false);
                      }}
                    >
                      恢复自动
                    </button>
                  )}
                </div>
                <div className="mood-popover-grid">
                  {palettes.map((p) => {
                    const isActive = displayedMood.id === p.id;
                    return (
                      <button
                        key={p.id}
                        className={`mood-popover-chip ${isActive ? "active" : ""}`}
                        onClick={() => {
                          api.setTrackMood(currentTrack.id, p.id, null);
                          setShowMoodPopover(false);
                        }}
                      >
                        <span
                          className="mood-popover-orb"
                          style={{
                            background: `linear-gradient(135deg, ${p.secondary_hex}, ${p.accent_hex})`,
                          }}
                        />
                        <span>{p.label_zh}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {currentTrack.acoustic && (
            <span className="meta-inline-text">
              {Math.round(currentTrack.acoustic.estimated_bpm)} BPM · {currentTrack.format}
            </span>
          )}
          {!currentTrack.acoustic && (
            <span className="meta-inline-text">{currentTrack.format}</span>
          )}
          <button
            className="curate-chip"
            onClick={() => setStudioTarget({ trackId: currentTrack.id, tab: "match" })}
            title="匹配或编辑当前曲目的封面与同步歌词"
          >
            <PenLine size={11.5} strokeWidth={1.7} />
            <span>
              {!currentTrack.has_cover || currentTrack.lyrics.length === 0
                ? "补全封面与歌词"
                : "封面与歌词"}
            </span>
          </button>
        </div>

        <div className="placard-title-lockup">
          {compactCover && (
            <button
              className="prism-jewel-cover"
              onClick={() => setStudioTarget({ trackId: currentTrack.id, tab: "match" })}
              title="点击更换封面或匹配歌词 · 当前封面已实时折射入右侧 3D 水晶"
            >
              {coverUrl ? (
                <img src={coverUrl} alt={currentTrack.title} draggable={false} />
              ) : (
                <Disc3 size={28} style={{ color: "rgb(var(--accent-rgb))", opacity: 0.85 }} />
              )}
              <span className="jewel-cover-ring" />
            </button>
          )}
          <div style={{ minWidth: 0 }}>
            <h1 className="track-headline">{currentTrack.title}</h1>
            <div className="track-subline">
              <span>{currentTrack.artist}</span>
              {currentTrack.album && <span>· {currentTrack.album}</span>}
            </div>
          </div>
        </div>

        {/* Ultra-delicate acoustic breath hairline replacing noisy dashboard bars */}
        <div className="placard-breath-line" aria-hidden="true">
          <div
            className="placard-breath-glow"
            style={{ width: `${Math.max(18, energyPct)}%` }}
          />
        </div>
        {displayedMood.subtitle && (
          <div className="placard-curatorial-note">{displayedMood.subtitle}</div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`lume-shell space-${visualSpace} ${zenMode ? "is-zen" : ""} ${platform.is_mobile ? "is-mobile" : ""}`}
      onClick={handleStageClick}
    >
      {/* Layer 0: Multi-Pass HDR Bloom WebGL2 Optical Art Engine (Raymarching / Fluted Glass / GPU History Nebula / Vinyl) */}
      <PrismCanvasEngine
        ref={prismEngineRef}
        telemetryRef={telemetryRef}
        space={visualSpace}
        coverUrl={coverUrl}
        seed={trackSeed}
        zenMode={zenMode}
        isEmpty={!currentTrack}
      />

      {/* Layer 1: 3D Depth-of-Field Audio-Reactive Bokeh Particle Field */}
      <NebulaParticles telemetryRef={telemetryRef} space={visualSpace} />

      {/* Architectural Inner Frame Rim echoing the Background Edge Halo */}
      <div className="stage-inner-bezel" />

      {/* Minimalist Draggable Gallery Topbar with Fluid Sliding Liquid Glass 4-Space Compass */}
      <header className={`lume-topbar ${zenMode ? "zen-hidden" : ""}`} data-tauri-drag-region>
        <div className="brand-mark">
          <PrismMarkIcon size={17} className="brand-prism-svg" />
          <span className="brand-title">乐棱</span>
        </div>

        {/* Center 4 Optical Art Space Switcher with Spring-Sliding Frosted Lens */}
        <nav className="space-compass" ref={compassRef} aria-label="艺术展厅切换">
          {lensRect.ready && (
            <span
              className="space-compass-lens"
              aria-hidden="true"
              style={{
                transform: `translate3d(${lensRect.left}px, 0, 0)`,
                width: `${lensRect.width}px`,
              }}
            />
          )}
          {VISUAL_SPACES.map((sp) => (
            <button
              key={sp.id}
              ref={(node) => {
                pillRefs.current[sp.id] = node;
              }}
              className={`space-pill ${visualSpace === sp.id ? "active" : ""}`}
              onClick={() => switchSpace(sp.id)}
              title={`${sp.labelZh}（快捷键 ${sp.hotkey}）— ${sp.desc}`}
            >
              <span>{sp.labelZh}</span>
            </button>
          ))}
        </nav>

        <div className="topbar-actions">
          {importingNotice && <span className="status-whisper">{importingNotice}</span>}

          {updateInfo?.has_update && (
            <button
              className="icon-pill update-available-pill"
              onClick={() => setShowUpdateModal(true)}
              title={`发现新版本 v${updateInfo.latest_version}（点击查看国内高速下载）`}
            >
              <ArrowDownToLine size={13.5} strokeWidth={1.8} />
              <span>v{updateInfo.latest_version}</span>
            </button>
          )}

          <button
            className={`icon-pill ${activeDrawer === "library" ? "active" : ""}`}
            onClick={() => setActiveDrawer(activeDrawer === "library" ? "none" : "library")}
            title="展开馆藏曲库"
          >
            <Library size={14} strokeWidth={1.65} />
            <span>曲库</span>
            {tracks.length > 0 && <span className="pill-count">{tracks.length}</span>}
          </button>

          <button
            className={`icon-pill ${activeDrawer === "sync" ? "active" : ""}`}
            onClick={() => setActiveDrawer(activeDrawer === "sync" ? "none" : "sync")}
            title="局域网扫码免线互传"
          >
            <QrCode size={14} strokeWidth={1.65} />
            <span>互传</span>
          </button>

          <button
            className={`icon-pill ${activeDrawer === "settings" ? "active" : ""}`}
            onClick={() => setActiveDrawer(activeDrawer === "settings" ? "none" : "settings")}
            title="沉浸光圈与色彩策展设置"
          >
            <SlidersHorizontal size={14} strokeWidth={1.65} />
            <span>光圈</span>
          </button>

          {!platform.is_mobile && (
            <>
              <span className="win-divider" />

              <button className="win-ctrl-btn" onClick={() => api.minimizeWindow()} title="最小化（播放中自动点亮沉浸光圈）">
                <Minus size={14} strokeWidth={1.65} />
              </button>
              <button
                className="win-ctrl-btn"
                onClick={() => api.toggleMaximizeWindow().then(setIsWindowMaximized)}
                title={isWindowMaximized ? "还原窗口" : "全屏画廊"}
                aria-label={isWindowMaximized ? "还原窗口" : "全屏画廊"}
              >
                {isWindowMaximized ? (
                  <Minimize2 size={12.5} strokeWidth={1.65} />
                ) : (
                  <Maximize2 size={12.5} strokeWidth={1.65} />
                )}
              </button>
              <button className="win-ctrl-btn danger" onClick={() => api.hideToTray()} title="收起至托盘继续后台播放">
                <X size={14} strokeWidth={1.65} />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Floating Liquid Glass Track-Change Capsule inside foreground stage (dismissable via ×) */}
      <LiquidTrackToast
        toast={stageToast}
        visible={stageToastVisible}
        toastKey={stageToastKey}
        placement="stage"
        onDismiss={dismissStageToast}
      />

      {/* Tap-to-Reveal Auto-Hiding Exit Pill in Zen Cinema Mode */}
      {zenMode && (
        <button
          className={`zen-exit-pill ${stageHudVisible ? "hud-revealed" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            setZenMode(false);
          }}
          title="退出纯享剧场模式 (F / Esc)"
        >
          <EyeOff size={13} />
          <span>退出纯享 · {currentTrack?.title ?? "乐棱"}</span>
        </button>
      )}

      {/* Main Stage: Each of the 4 Spaces has its own bespoke architectural choreography */}
      <main className={`lume-stage ${zenMode ? "zen-stage" : ""}`}>
        {!currentTrack ? (
          <div
            className={`empty-gallery ${
              visualSpace === "prism" || visualSpace === "vinyl" ? "empty-over-crystal" : ""
            }`}
          >
            {visualSpace !== "prism" && visualSpace !== "vinyl" && (
              <div className="empty-prism-sculpture" aria-hidden="true">
                <div className="empty-prism-diamond" />
                <div className="empty-prism-ring" />
              </div>
            )}
            <h1 className="empty-title">乐棱</h1>
            <p className="empty-desc">
              {platform.is_mobile ? "导入手机本地音乐，或从电脑局域网同步" : "拖入本地音频，开始聆听"}
            </p>
            <div className="gallery-cta-row">
              {platform.is_mobile ? (
                <>
                  <button className="btn-gallery" onClick={handleScanAndroidMusic}>
                    <Smartphone size={14} strokeWidth={1.8} />
                    <span>扫描手机音乐</span>
                  </button>
                  <button className="btn-gallery subtle" onClick={handleImportFiles}>
                    <Upload size={14} strokeWidth={1.8} />
                    <span>选择音频文件</span>
                  </button>
                  <button className="btn-gallery subtle" onClick={() => setActiveDrawer("sync")}>
                    <QrCode size={14} strokeWidth={1.7} />
                    <span>电脑互传</span>
                  </button>
                </>
              ) : (
                <>
                  <button className="btn-gallery" onClick={handleImportFiles}>
                    <Upload size={14} strokeWidth={1.8} />
                    <span>导入音频</span>
                  </button>
                  <button className="btn-gallery subtle" onClick={handleImportFolder}>
                    <FolderPlus size={14} strokeWidth={1.7} />
                    <span>选择文件夹</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : zenMode ? (
          /* ZEN CINEMA MODE: Respects Lyrics ON/OFF across ALL 4 Spaces! */
          <div className="zen-cinema-overlay">
            {showLyrics && currentTrack.lyrics.length > 0 && (
              <div className="monolith-cinema-wrap zen-lyrics-cinema">
                <LyricsStage
                  key={currentTrack.id}
                  lyrics={currentTrack.lyrics}
                  positionMs={positionMs}
                  offsetMs={currentTrack.lyric_offset_ms ?? 0}
                  isPlaying={playback.is_playing}
                  isMatching={matchingTrackId === currentTrack.id}
                  moodSubtitle={displayedMood.subtitle}
                  cinemaMode
                  hudRevealed={stageHudVisible}
                  onSeek={(ms) => api.seekTo(ms)}
                  onAutoMatch={() => handleAutoMatchTrack(currentTrack.id)}
                  onOpenStudio={() => setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" })}
                />
              </div>
            )}
          </div>
        ) : visualSpace === "prism" ? (
          /* SPACE 1 · PRISM SINGULARITY: Left bespoke editorial placard / lyrics + Right open 3D Raymarched Crystal Sculpture! */
          <div className="prism-hero-stage space-stage-enter">
            <div className="prism-hero-left">
              {showLyrics ? (
                <div className="stage-lyrics-wrap">
                  <div className="lyrics-header-mini">
                    <button
                      className="lyrics-mini-cover"
                      onClick={() => setStudioTarget({ trackId: currentTrack.id, tab: "match" })}
                      title="封面与歌词设置"
                    >
                      {coverUrl ? (
                        <img src={coverUrl} alt={currentTrack.title} draggable={false} />
                      ) : (
                        <Disc3 size={15} style={{ opacity: 0.68 }} />
                      )}
                    </button>
                    <div className="lyrics-mini-meta">
                      <div className="lyrics-mini-title">{currentTrack.title}</div>
                      <div className="lyrics-mini-artist">{currentTrack.artist}</div>
                    </div>
                    <button
                      className={`lyrics-header-edit-btn ${stageHudVisible ? "hud-revealed" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" });
                      }}
                      title="更换歌词版本、对齐进度或更换封面"
                    >
                      <PenLine size={12} strokeWidth={1.65} />
                      <span>词 / 封面</span>
                    </button>
                  </div>
                  <LyricsStage
                    lyrics={currentTrack.lyrics}
                    positionMs={positionMs}
                    offsetMs={currentTrack.lyric_offset_ms ?? 0}
                    isPlaying={playback.is_playing}
                    isMatching={matchingTrackId === currentTrack.id}
                    moodSubtitle={displayedMood.subtitle}
                    hideToolbar
                    hudRevealed={stageHudVisible}
                    onSeek={(ms) => api.seekTo(ms)}
                    onAutoMatch={() => handleAutoMatchTrack(currentTrack.id)}
                    onOpenStudio={() => setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" })}
                  />
                </div>
              ) : (
                renderPlacard(true)
              )}
            </div>
            <div className="prism-hero-right" aria-hidden="true" />
          </div>
        ) : visualSpace === "vinyl" ? (
          /* SPACE 2 · LIQUID VINYL 7.0: Full-Screen Native WebGL2 3D Liquid Obsidian Vinyl + Transparent Tactile Interaction Zone */
          <div className="editorial-stage space-stage-enter">
            <div className="stage-left">
              <div
                className="vinyl-3d-stage-zone"
                title="点击播放 / 暂停 · 左右拖拽可激光落针定位进度"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  vinylDragRef.current = { startX: e.clientX, dragging: true, moved: false };
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!vinylDragRef.current.dragging) return;
                  const effDur = durationMs || currentTrack.duration_ms || 0;
                  if (effDur <= 0) return;
                  if (Math.abs(e.clientX - vinylDragRef.current.startX) > 6) {
                    vinylDragRef.current.moved = true;
                  }
                  if (vinylDragRef.current.moved) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(rect.width, 1)));
                    setVinylScrubPct(Math.round(r * 100));
                    api.seekTo(r * effDur);
                  }
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  const wasMoved = vinylDragRef.current.moved;
                  vinylDragRef.current.dragging = false;
                  vinylDragRef.current.moved = false;
                  setVinylScrubPct(null);
                  e.currentTarget.releasePointerCapture?.(e.pointerId);
                  if (!wasMoved) {
                    prismEngineRef.current?.triggerRipple(e.clientX, e.clientY);
                    api.togglePlayPause();
                  }
                }}
                onPointerCancel={() => {
                  vinylDragRef.current.dragging = false;
                  vinylDragRef.current.moved = false;
                  setVinylScrubPct(null);
                }}
              >
                {vinylScrubPct !== null && (
                  <div className="vinyl-groove-hint">落针定位 · {vinylScrubPct}%</div>
                )}
                {!showLyrics && (
                  <button
                    className={`vinyl-curate-btn ${stageHudVisible ? "hud-revealed" : ""}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setStudioTarget({ trackId: currentTrack.id, tab: "match" });
                    }}
                  >
                    <PenLine size={11.5} strokeWidth={1.65} />
                    <span>封面与歌词</span>
                  </button>
                )}
              </div>
            </div>
            <div className="stage-right">
              {showLyrics ? (
                <div className="stage-lyrics-wrap">
                  <div className="lyrics-header-mini">
                    <div className="lyrics-mini-meta">
                      <div className="lyrics-mini-title">{currentTrack.title}</div>
                      <div className="lyrics-mini-artist">{currentTrack.artist}</div>
                    </div>
                    <button
                      className={`lyrics-header-edit-btn ${stageHudVisible ? "hud-revealed" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" });
                      }}
                      title="更换歌词版本、对齐进度或更换封面"
                    >
                      <PenLine size={12} strokeWidth={1.65} />
                      <span>词 / 封面</span>
                    </button>
                  </div>
                  <LyricsStage
                    lyrics={currentTrack.lyrics}
                    positionMs={positionMs}
                    offsetMs={currentTrack.lyric_offset_ms ?? 0}
                    isPlaying={playback.is_playing}
                    isMatching={matchingTrackId === currentTrack.id}
                    moodSubtitle={displayedMood.subtitle}
                    hideToolbar
                    hudRevealed={stageHudVisible}
                    onSeek={(ms) => api.seekTo(ms)}
                    onAutoMatch={() => handleAutoMatchTrack(currentTrack.id)}
                    onOpenStudio={() => setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" })}
                  />
                </div>
              ) : (
                renderPlacard(false)
              )}
            </div>
          </div>
        ) : visualSpace === "nebula" ? (
          /* SPACE 3 · ACOUSTIC NEBULA: Elevated sky-horizon float leaving full 3D soundwave terrain unobstructed below! */
          <div className="nebula-stage space-stage-enter">
            {showLyrics ? (
              <div className="monolith-cinema-wrap">
                <LyricsStage
                  key={currentTrack.id}
                  lyrics={currentTrack.lyrics}
                  positionMs={positionMs}
                  offsetMs={currentTrack.lyric_offset_ms ?? 0}
                  isPlaying={playback.is_playing}
                  isMatching={matchingTrackId === currentTrack.id}
                  moodSubtitle={displayedMood.subtitle}
                  cinemaMode
                  hudRevealed={stageHudVisible}
                  onSeek={(ms) => api.seekTo(ms)}
                  onAutoMatch={() => handleAutoMatchTrack(currentTrack.id)}
                  onOpenStudio={() => setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" })}
                />
              </div>
            ) : (
              <div key={currentTrack.id} className="nebula-crown stage-track-enter">
                <button
                  className="nebula-cover-medallion"
                  onClick={() => setStudioTarget({ trackId: currentTrack.id, tab: "match" })}
                  title="点击匹配或更换封面"
                >
                  {coverUrl ? (
                    <img src={coverUrl} alt={currentTrack.title} draggable={false} />
                  ) : (
                    <Disc3 size={34} style={{ color: "rgb(var(--accent-rgb))" }} />
                  )}
                </button>
                <div className="nebula-kicker">
                  <span className="mood-dot" />
                  <span>
                    {displayedMood.en} · {displayedMood.zh}
                  </span>
                  {currentTrack.acoustic && (
                    <span>· {Math.round(currentTrack.acoustic.estimated_bpm)} BPM</span>
                  )}
                </div>
                <h1 className="nebula-headline">{currentTrack.title}</h1>
                <div className="nebula-subline">
                  {currentTrack.artist}
                  {currentTrack.album ? ` · ${currentTrack.album}` : ""}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* SPACE 4 · KINETIC MONOLITH: Full-bleed Fluted Architectural Glass — toggles cleanly between Cinema Lyrics & Editorial Cover Poster! */
          <div className="monolith-stage space-stage-enter">
            {showLyrics ? (
              <>
                <div key={`mono-head-${currentTrack.id}`} className="monolith-header-ribbon stage-track-enter">
                  <button
                    className="monolith-mini-cover"
                    onClick={() => setStudioTarget({ trackId: currentTrack.id, tab: "match" })}
                    title="点击更换封面或歌词版本"
                  >
                    {coverUrl ? (
                      <img src={coverUrl} alt={currentTrack.title} draggable={false} />
                    ) : (
                      <Disc3 size={18} style={{ color: "rgb(var(--accent-rgb))" }} />
                    )}
                  </button>
                  <div style={{ minWidth: 0 }}>
                    <div className="monolith-track-title">{currentTrack.title}</div>
                    <div className="monolith-track-artist">
                      {currentTrack.artist}
                      {currentTrack.album ? ` · ${currentTrack.album}` : ""}
                    </div>
                  </div>
                </div>

                <div className="monolith-cinema-wrap">
                  <LyricsStage
                    lyrics={currentTrack.lyrics}
                    positionMs={positionMs}
                    offsetMs={currentTrack.lyric_offset_ms ?? 0}
                    isPlaying={playback.is_playing}
                    isMatching={matchingTrackId === currentTrack.id}
                    moodSubtitle={displayedMood.subtitle}
                    cinemaMode
                    hudRevealed={stageHudVisible}
                    onSeek={(ms) => api.seekTo(ms)}
                    onAutoMatch={() => handleAutoMatchTrack(currentTrack.id)}
                    onOpenStudio={() => setStudioTarget({ trackId: currentTrack.id, tab: "lyrics" })}
                  />
                </div>
              </>
            ) : (
              /* Editorial Fluted-Glass Cover Gallery Poster when user toggles off lyrics in 长虹诗幕 */
              <div key={`mono-poster-${currentTrack.id}`} className="monolith-poster stage-track-enter">
                <button
                  className="monolith-poster-cover"
                  onClick={() => setStudioTarget({ trackId: currentTrack.id, tab: "match" })}
                  title="点击更换封面或匹配歌词"
                >
                  {coverUrl ? (
                    <img src={coverUrl} alt={currentTrack.title} draggable={false} />
                  ) : (
                    <Disc3 size={56} style={{ color: "rgb(var(--accent-rgb))", opacity: 0.85 }} />
                  )}
                  <span className="jewel-cover-ring" />
                </button>
                <div className="nebula-kicker">
                  <span className="mood-dot" />
                  <span>
                    {displayedMood.en} · {displayedMood.zh}
                  </span>
                  {currentTrack.acoustic && (
                    <span>· {Math.round(currentTrack.acoustic.estimated_bpm)} BPM</span>
                  )}
                </div>
                <h1 className="monolith-poster-title">{currentTrack.title}</h1>
                <div className="nebula-subline">
                  {currentTrack.artist}
                  {currentTrack.album ? ` · ${currentTrack.album}` : ""}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Sculpted Waveform Floating Frosted-Glass Transport Dock */}
      <GlassControls
        track={currentTrack}
        playback={playback}
        positionMs={positionMs}
        durationMs={durationMs}
        bassPulse={bands.bass}
        telemetryRef={telemetryRef}
        showLyrics={showLyrics}
        zenMode={zenMode}
        isMobile={platform.is_mobile}
        onToggleLyrics={toggleLyrics}
        onToggleZen={() => setZenMode((v) => !v)}
        onToggleFavorite={() => currentTrack && api.toggleFavorite(currentTrack.id)}
        onTogglePlay={() => api.togglePlayPause()}
        onPrev={() => api.prevTrack()}
        onNext={() => api.nextTrack()}
        onSeek={(ms) => api.seekTo(ms)}
        onVolume={(v) => api.setVolume(v)}
        onCycleMode={handleCycleMode}
        onEnterHalo={handleEnterHalo}
      />

      {/* Slide-out Glass Drawers */}
      {activeDrawer === "library" && (
        <LibraryDrawer
          tracks={tracks}
          playlists={playlists}
          palettes={palettes}
          currentTrackId={playback.current_track_id}
          isPlaying={playback.is_playing}
          watchedFolders={watchedFolders}
          batchEnriching={batchEnriching}
          isMobile={platform.is_mobile}
          onClose={() => setActiveDrawer("none")}
          onPlayTrack={(id, q) => safePlayTrack(id, q)}
          onImportFiles={handleImportFiles}
          onImportFolder={handleImportFolder}
          onScanPhoneMusic={handleScanAndroidMusic}
          onRescanFolders={() => api.rescanFolders()}
          onBatchEnrich={handleBatchEnrichLibrary}
          onOpenTrackStudio={(id) => {
            setActiveDrawer("none");
            setStudioTarget({ trackId: id, tab: "match" });
          }}
          onToggleFavorite={(id) => api.toggleFavorite(id)}
          onRemoveTrack={(id) => api.removeTrack(id)}
          onSetTrackMood={(id, mood) => api.setTrackMood(id, mood, null)}
          onCreatePlaylist={(name) => api.createPlaylist(name)}
          onDeletePlaylist={(id) => api.deletePlaylist(id)}
          onAddToPlaylist={(pid, tid) => api.addToPlaylist(pid, tid)}
          onRemoveFromPlaylist={(pid, tid) => api.removeFromPlaylist(pid, tid)}
        />
      )}

      {activeDrawer === "settings" && (
        <SettingsDrawer
          config={haloConfig}
          monitors={monitors}
          audioDevices={audioDevices}
          palettes={palettes}
          currentTrack={currentTrack}
          haloActive={playback.halo_active}
          suppressedReason={playback.halo_suppressed_reason}
          isMobile={platform.is_mobile}
          overlayPermission={platform.overlay_permission}
          updateInfo={updateInfo}
          checkingUpdate={checkingUpdate}
          onCheckUpdate={() => handleCheckForUpdates(false)}
          onOpenUpdateModal={() => {
            setActiveDrawer("none");
            setShowUpdateModal(true);
          }}
          onRequestOverlayPermission={handleRequestOverlayPermission}
          onClose={() => setActiveDrawer("none")}
          onChangeConfig={(cfg) => {
            setHaloConfig(cfg);
            api.updateHaloConfig(cfg);
          }}
          onSelectAudioDevice={async (name) => {
            const devs = await api.setAudioDevice(name);
            setAudioDevices(devs);
          }}
          onToggleHaloNow={() => api.toggleHaloManual()}
          onSetCurrentTrackMood={(mood: MoodId | null) =>
            currentTrack && api.setTrackMood(currentTrack.id, mood, null)
          }
        />
      )}

      {activeDrawer === "sync" && (
        <LanSyncDrawer
          status={syncStatus}
          busy={syncBusy}
          pullBusy={pullBusy}
          pullProgress={pullProgress}
          pullResult={pullResult}
          isMobile={platform.is_mobile}
          onClose={() => setActiveDrawer("none")}
          onStart={handleStartSync}
          onStop={handleStopSync}
          onPullFromPeer={handlePullFromLanPeer}
        />
      )}

      {studioTrack && studioTarget && (
        <MetadataStudioModal
          track={studioTrack}
          coverUrl={studioCoverUrl}
          initialTab={studioTarget.tab}
          isMobile={platform.is_mobile}
          positionMs={positionMs}
          isCurrentTrack={studioTrack.id === currentTrack?.id}
          onClose={() => setStudioTarget(null)}
          onNotice={(msg) => showNotice(msg, 3000)}
        />
      )}

      {showUpdateModal && updateInfo && (
        <>
          <div className="drawer-backdrop" onClick={() => setShowUpdateModal(false)} />
          <section className="update-modal" role="dialog" aria-label="乐棱版本更新">
            <div className="drawer-head compact-head">
              <div>
                <div className="drawer-title">发现新版本 v{updateInfo.latest_version}</div>
                <div className="ios-sub">
                  当前 v{updateInfo.current_version} · 校验源 {updateInfo.source}
                </div>
              </div>
              <button className="icon-btn" onClick={() => setShowUpdateModal(false)} title="关闭">
                <X size={16} strokeWidth={1.7} />
              </button>
            </div>
            <div className="update-modal-body">
              <div className="update-notes-box">
                {updateInfo.release_notes || "包含多项音画引擎、歌词与稳定性优化。"}
              </div>
              <div className="update-modal-actions">
                <button
                  className="btn-gallery"
                  style={{ flex: 1, height: 40, justifyContent: "center" }}
                  onClick={() =>
                    api.openExternalUrl(updateInfo.mirror_download_url || updateInfo.download_url)
                  }
                >
                  <Download size={14.5} strokeWidth={1.85} />
                  <span>国内高速下载（免梯子）</span>
                </button>
                <button
                  className="btn-gallery subtle"
                  style={{ height: 40, padding: "0 16px" }}
                  onClick={() =>
                    api.openExternalUrl(updateInfo.download_url || updateInfo.release_page_url)
                  }
                >
                  <ExternalLink size={14} strokeWidth={1.75} />
                  <span>GitHub 官方</span>
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {isDraggingOver && (
        <div className="drop-veil">
          <div className="empty-kicker">DROP TO IMPORT</div>
          <div style={{ fontFamily: "var(--font-display)", fontSize: 24, fontWeight: 600, letterSpacing: "-0.01em" }}>
            释放以导入音频、封面图片或 .lrc 歌词
          </div>
        </div>
      )}
    </div>
  );
}

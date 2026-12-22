import { memo, useMemo, useRef, useState } from "react";
import {
  AlignLeft,
  Eye,
  EyeOff,
  Heart,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { HaloRingIcon } from "./BrandIcons";
import { formatDuration } from "../lib/palettes";
import type { AudioTelemetry, PlaybackMode, PlaybackState, Track } from "../types/lume";

interface GlassControlsProps {
  track: Track | null;
  playback: PlaybackState;
  positionMs: number;
  durationMs: number;
  bassPulse: number;
  telemetryRef: React.MutableRefObject<AudioTelemetry>;
  showLyrics: boolean;
  zenMode: boolean;
  isMobile?: boolean;
  onToggleLyrics: () => void;
  onToggleZen: () => void;
  onToggleFavorite: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onVolume: (v: number) => void;
  onCycleMode: () => void;
  onEnterHalo: () => void;
}

const MODE_LABELS: Record<PlaybackMode, string> = {
  sequential: "列表循环",
  loop_one: "单曲循环",
  shuffle: "随机漫游",
};

const DESKTOP_BAR_COUNT = 72;
const MOBILE_BAR_COUNT = 46;

export const GlassControls = memo(function GlassControls({
  track,
  playback,
  positionMs,
  durationMs,
  bassPulse,
  telemetryRef,
  showLyrics,
  zenMode,
  isMobile = false,
  onToggleLyrics,
  onToggleZen,
  onToggleFavorite,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolume,
  onCycleMode,
  onEnterHalo,
}: GlassControlsProps) {
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; ms: number; barIdx: number } | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const scrubDraggingRef = useRef(false);
  const volDraggingRef = useRef(false);

  const barCount = isMobile ? MOBILE_BAR_COUNT : DESKTOP_BAR_COUNT;
  const effectiveDuration = durationMs || track?.duration_ms || 0;
  const ratio = effectiveDuration > 0 ? Math.min(1, Math.max(0, positionMs / effectiveDuration)) : 0;
  const activeBarFloat = ratio * barCount;

  // Prefer REAL Rust-decoded whole-track loudness peaks; fewer bars on mobile for crisp touch spacing & perf
  const waveBars = useMemo(() => {
    const realPeaks = track?.waveform_peaks;
    if (realPeaks && realPeaks.length >= 16) {
      if (realPeaks.length === barCount) return realPeaks;
      const resampled: number[] = [];
      for (let i = 0; i < barCount; i++) {
        const idx = (i / (barCount - 1)) * (realPeaks.length - 1);
        const i0 = Math.floor(idx);
        const i1 = Math.min(realPeaks.length - 1, i0 + 1);
        const frac = idx - i0;
        resampled.push(realPeaks[i0] * (1 - frac) + realPeaks[i1] * frac);
      }
      return resampled;
    }

    const seedStr = track ? track.id + track.title : "yueleng-prism";
    let h = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const energy = track?.acoustic?.energy ?? 0.55;
    const perc = track?.acoustic?.percussiveness ?? 0.5;
    const bars: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const u = i / (barCount - 1);
      const phraseEnv = Math.sin(u * Math.PI) * 0.65 + 0.35;
      const harmonic =
        0.5 +
        0.28 * Math.sin(u * 13.0 + (h & 31)) +
        0.18 * Math.cos(u * 29.0 + ((h >>> 5) & 31)) +
        0.14 * Math.sin(u * 47.0 + ((h >>> 10) & 31));
      const pseudoRand = (((Math.imul(h ^ (i * 2654435761), 2246822519) >>> 16) & 1023) / 1023);
      const height = Math.max(
        0.16,
        Math.min(1.0, (0.24 + energy * 0.35 + harmonic * 0.32 + pseudoRand * (0.18 + perc * 0.22)) * phraseEnv),
      );
      bars.push(height);
    }
    return bars;
  }, [barCount, track?.waveform_peaks, track?.id, track?.title, track?.acoustic?.energy, track?.acoustic?.percussiveness]);

  const computeScrubInfo = (clientX: number, rect: DOMRect) => {
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    return {
      ratio: r,
      pct: r * 100,
      ms: r * effectiveDuration,
      barIdx: Math.round(r * (barCount - 1)),
    };
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveDuration <= 0) return;
    scrubDraggingRef.current = true;
    setIsScrubbing(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const info = computeScrubInfo(e.clientX, e.currentTarget.getBoundingClientRect());
    setHoverInfo({ pct: info.pct, ms: info.ms, barIdx: info.barIdx });
    onSeek(info.ms);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (effectiveDuration <= 0) return;
    const info = computeScrubInfo(e.clientX, e.currentTarget.getBoundingClientRect());
    setHoverInfo({ pct: info.pct, ms: info.ms, barIdx: info.barIdx });
    if (scrubDraggingRef.current) {
      onSeek(info.ms);
    }
  };

  const handleScrubPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubDraggingRef.current) {
      scrubDraggingRef.current = false;
      setIsScrubbing(false);
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
  };

  const handleScrubPointerLeave = () => {
    if (!scrubDraggingRef.current) {
      setHoverInfo(null);
    }
  };

  const handleDockMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    const ny = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
    // Update localized CSS vars directly on the dock element without triggering a React re-render of 72 bars!
    e.currentTarget.style.setProperty("--dock-glow-x", `${nx.toFixed(1)}%`);
    e.currentTarget.style.setProperty("--dock-glow-y", `${ny.toFixed(1)}%`);
  };

  const updateVolumeFromPointer = (clientX: number, rect: DOMRect) => {
    const v = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    onVolume(v);
  };

  const specSnapshot = telemetryRef.current.spectrum;
  const volPct = Math.round(playback.volume * 100);

  return (
    <div className={`transport-dock ${zenMode ? "zen-hidden" : ""} ${isMobile ? "is-mobile-dock" : ""}`}>
      <div
        className={`transport-glass liquid-glass-panel ${isMobile ? "mobile-transport" : ""}`}
        onMouseMove={isMobile ? undefined : handleDockMove}
      >
        <div className="transport-prism-rim" />

        {/* Real Whole-Track Sculptural Audio Waveform Timeline */}
        <div className="scrubber-row">
          <span className="time-mono">{formatDuration(positionMs)}</span>
          <div
            className={`wave-scrubber ${isScrubbing ? "scrubbing" : ""}`}
            onPointerDown={handleScrubPointerDown}
            onPointerMove={handleScrubPointerMove}
            onPointerUp={handleScrubPointerUp}
            onPointerCancel={handleScrubPointerUp}
            onPointerLeave={handleScrubPointerLeave}
            title="点击或拖拽声波轨道跳转进度"
          >
            {hoverInfo && (
              <div className="scrubber-tooltip" style={{ left: `${hoverInfo.pct}%` }}>
                {formatDuration(hoverInfo.ms)}
              </div>
            )}
            <div className="wave-bars-row">
              {waveBars.map((baseH, idx) => {
                const isPlayed = idx <= activeBarFloat;
                const distToHead = Math.abs(idx - activeBarFloat);
                const specIdx = Math.min(63, Math.floor((idx / barCount) * 63));
                const liveLift =
                  playback.is_playing && distToHead < 5.0
                    ? (specSnapshot[specIdx] ?? 0) * (1 - distToHead / 5.0) * 0.42
                    : 0;
                const hoverLift =
                  hoverInfo !== null
                    ? Math.max(0, 1 - Math.abs(idx - hoverInfo.barIdx) / 4.8) * 0.34
                    : 0;
                const finalH = Math.min(1, baseH * 0.80 + liveLift + hoverLift);

                return (
                  <span
                    key={idx}
                    className={`wave-bar ${isPlayed ? "played" : ""} ${distToHead < 1.15 ? "head" : ""}`}
                    style={{ height: `${Math.round(finalH * 100)}%` }}
                  />
                );
              })}
            </div>
          </div>
          <span className="time-mono right">{formatDuration(effectiveDuration)}</span>
        </div>

        {isMobile ? (
          <>
            {/* Mobile Row 2: Symmetric 5-Column Flagship Transport with Dead-Center Play Orb */}
            <div className="mobile-primary-controls">
              <button
                className={`icon-btn dock-ghost mobile-side-btn ${playback.playback_mode !== "sequential" ? "active" : ""}`}
                onClick={onCycleMode}
                aria-label={`播放模式：${MODE_LABELS[playback.playback_mode]}`}
              >
                {playback.playback_mode === "loop_one" ? (
                  <Repeat1 size={18} strokeWidth={1.75} />
                ) : playback.playback_mode === "shuffle" ? (
                  <Shuffle size={18} strokeWidth={1.75} />
                ) : (
                  <Repeat size={18} strokeWidth={1.75} />
                )}
              </button>

              <button
                className="icon-btn dock-ghost transport-step mobile-step-btn"
                onClick={onPrev}
                aria-label="上一首"
              >
                <SkipBack size={21} strokeWidth={1.8} fill="currentColor" />
              </button>

              <button
                className={`play-orb mobile-play-orb ${playback.is_playing ? "is-playing" : ""}`}
                onClick={onTogglePlay}
                aria-label="播放 / 暂停"
                style={{
                  transform: playback.is_playing
                    ? `scale(${(1 + bassPulse * 0.045).toFixed(3)})`
                    : undefined,
                }}
              >
                {playback.is_playing ? (
                  <Pause size={21} strokeWidth={2.2} fill="currentColor" />
                ) : (
                  <Play size={21} strokeWidth={2.0} fill="currentColor" style={{ marginLeft: 2.5 }} />
                )}
              </button>

              <button
                className="icon-btn dock-ghost transport-step mobile-step-btn"
                onClick={onNext}
                aria-label="下一首"
              >
                <SkipForward size={21} strokeWidth={1.8} fill="currentColor" />
              </button>

              <button
                className={`icon-btn dock-ghost mobile-side-btn ${track?.favorite ? "favorited" : ""}`}
                onClick={onToggleFavorite}
                disabled={!track}
                aria-label={track?.favorite ? "取消收藏" : "收藏此曲"}
              >
                <Heart size={18} strokeWidth={1.75} fill={track?.favorite ? "currentColor" : "none"} />
              </button>
            </div>

            {/* Mobile Row 3: Clean Balanced 3-Item Utility Pill Bar */}
            <div className="mobile-utility-bar">
              <button
                className={`mobile-util-pill ${showLyrics ? "active" : ""}`}
                onClick={onToggleLyrics}
              >
                <AlignLeft size={13.5} strokeWidth={1.8} />
                <span>歌词</span>
              </button>
              <button
                className={`mobile-util-pill ${zenMode ? "active" : ""}`}
                onClick={onToggleZen}
              >
                {zenMode ? <EyeOff size={13.5} strokeWidth={1.8} /> : <Eye size={13.5} strokeWidth={1.8} />}
                <span>纯享</span>
              </button>
              <button
                className="mobile-util-pill accent"
                onClick={onEnterHalo}
              >
                <HaloRingIcon size={13.5} />
                <span>边缘光圈</span>
              </button>
            </div>
          </>
        ) : (
          <div className="controls-row">
            <div className="controls-left">
              <button
                className={`icon-btn dock-ghost ${playback.playback_mode !== "sequential" ? "active" : ""}`}
                onClick={onCycleMode}
                title={`播放模式：${MODE_LABELS[playback.playback_mode]}`}
              >
                {playback.playback_mode === "loop_one" ? (
                  <Repeat1 size={15.5} strokeWidth={1.7} />
                ) : playback.playback_mode === "shuffle" ? (
                  <Shuffle size={15.5} strokeWidth={1.7} />
                ) : (
                  <Repeat size={15.5} strokeWidth={1.7} />
                )}
              </button>

              <button
                className={`icon-btn dock-ghost ${track?.favorite ? "favorited" : ""}`}
                onClick={onToggleFavorite}
                disabled={!track}
                title={track?.favorite ? "取消收藏" : "收藏此曲"}
              >
                <Heart size={15.5} strokeWidth={1.7} fill={track?.favorite ? "currentColor" : "none"} />
              </button>

              <button
                className={`icon-btn dock-ghost ${showLyrics ? "active" : ""}`}
                onClick={onToggleLyrics}
                title="切换歌词画布 (L)"
              >
                <AlignLeft size={15.5} strokeWidth={1.7} />
              </button>

              <button
                className={`icon-btn dock-ghost ${zenMode ? "active" : ""}`}
                onClick={onToggleZen}
                title={zenMode ? "退出纯享剧场模式 (F)" : "进入纯享无界剧场模式 (F)"}
              >
                {zenMode ? <EyeOff size={15.5} strokeWidth={1.7} /> : <Eye size={15.5} strokeWidth={1.7} />}
              </button>
            </div>

            <div className="controls-center">
              <button className="icon-btn dock-ghost transport-step" onClick={onPrev} title="上一首">
                <SkipBack size={17} strokeWidth={1.75} fill="currentColor" />
              </button>
              <button
                className={`play-orb ${playback.is_playing ? "is-playing" : ""}`}
                onClick={onTogglePlay}
                title="播放 / 暂停 (Space)"
                style={{
                  transform: playback.is_playing
                    ? `scale(${(1 + bassPulse * 0.045).toFixed(3)})`
                    : undefined,
                }}
              >
                {playback.is_playing ? (
                  <Pause size={17} strokeWidth={2.2} fill="currentColor" />
                ) : (
                  <Play size={17} strokeWidth={2.0} fill="currentColor" style={{ marginLeft: 2 }} />
                )}
              </button>
              <button className="icon-btn dock-ghost transport-step" onClick={onNext} title="下一首">
                <SkipForward size={17} strokeWidth={1.75} fill="currentColor" />
              </button>
            </div>

            <div className="controls-right">
              <button
                className="icon-btn dock-ghost volume-desktop-only"
                onClick={() => onVolume(playback.volume > 0.01 ? 0 : 0.85)}
                title="静音切换"
              >
                {playback.volume <= 0.01 ? (
                  <VolumeX size={15.5} strokeWidth={1.7} />
                ) : (
                  <Volume2 size={15.5} strokeWidth={1.7} />
                )}
              </button>

              {/* Custom Minimalist Frosted Volume Bar (Desktop only; mobile uses physical volume keys) */}
              <div
                className="liquid-volume-bar volume-desktop-only"
                role="slider"
                aria-label="音量"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={volPct}
                title={`音量 ${volPct}%`}
                onPointerDown={(e) => {
                  volDraggingRef.current = true;
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  updateVolumeFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
                }}
                onPointerMove={(e) => {
                  if (!volDraggingRef.current) return;
                  updateVolumeFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
                }}
                onPointerUp={(e) => {
                  volDraggingRef.current = false;
                  e.currentTarget.releasePointerCapture?.(e.pointerId);
                }}
              >
                <div className="liquid-volume-rail">
                  <div className="liquid-volume-fill" style={{ width: `${volPct}%` }} />
                </div>
                <span className="liquid-volume-bead" style={{ left: `${volPct}%` }} />
              </div>

              <button
                className="halo-launch-btn"
                onClick={onEnterHalo}
                title="最小化并立即点亮屏幕四周声纹光圈 (快捷键 Ctrl+Alt+L)"
              >
                <HaloRingIcon size={14} />
                <span className="halo-launch-label">沉浸光圈</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

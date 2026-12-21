import { useEffect, useMemo, useRef } from "react";
import { Loader2, PenLine, RefreshCw, Search } from "lucide-react";
import type { LyricLine } from "../types/lume";

interface LyricsStageProps {
  lyrics: LyricLine[];
  positionMs: number;
  offsetMs: number;
  isPlaying?: boolean;
  isMatching?: boolean;
  moodSubtitle?: string;
  cinemaMode?: boolean;
  hideToolbar?: boolean;
  onSeek: (ms: number) => void;
  onAutoMatch: () => void;
  onOpenStudio: () => void;
}

/**
 * 乐棱 4.0 · Optical Poetry Stage (光学诗幕 4.0)
 * - Exact viewport-relative `getBoundingClientRect()` centering locks the active line dead-on
 *   the golden-ratio optical focus axis (~44% height), even for the very first and last lines.
 * - True 60fps RAF-interpolated liquid luminance sweep across the active lyric phrase (zero React churn!)
 * - Asymmetric cinematic time-depth: past verses dissolve into mist, active verse burns luminous white-gold
 *   inside an optical spotlight halo + prism reading needle, upcoming verse rises crisply ahead.
 * - Breathing 3-droplet interlude indicator during intros & long instrumental passages.
 */
export function LyricsStage({
  lyrics,
  positionMs,
  offsetMs,
  isPlaying = true,
  isMatching = false,
  moodSubtitle,
  cinemaMode = false,
  hideToolbar = false,
  onSeek,
  onAutoMatch,
  onOpenStudio,
}: LyricsStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeNodeRef = useRef<HTMLDivElement | null>(null);
  const userScrollPauseUntilRef = useRef<number>(0);
  const springPosRef = useRef<number | null>(null);
  const springVelRef = useRef<number>(0);
  const lastTrackSignatureRef = useRef<string>("");

  // Smooth high-precision playback clock anchor for buttery 60fps fluid karaoke light sweep
  const clockAnchorRef = useRef({ posMs: positionMs, wallMs: performance.now() });
  useEffect(() => {
    clockAnchorRef.current = { posMs: positionMs, wallMs: performance.now() };
  }, [positionMs]);

  const effectivePos = Math.max(0, positionMs + offsetMs);

  const trackSignature = useMemo(
    () => (lyrics.length > 0 ? `${lyrics.length}-${lyrics[0].time_ms}-${lyrics[0].text}` : "empty"),
    [lyrics],
  );

  // Reset scroll spring cleanly when switching to a different track's lyrics
  useEffect(() => {
    if (trackSignature !== lastTrackSignatureRef.current) {
      lastTrackSignatureRef.current = trackSignature;
      springPosRef.current = null;
      springVelRef.current = 0;
      userScrollPauseUntilRef.current = 0;
    }
  }, [trackSignature]);

  const activeIdx = useMemo(() => {
    if (lyrics.length === 0) return -1;
    if (effectivePos + 220 < lyrics[0].time_ms && lyrics[0].time_ms > 2600) {
      return -1;
    }
    let idx = 0;
    for (let i = 0; i < lyrics.length; i++) {
      if (effectivePos + 180 >= lyrics[i].time_ms) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics, effectivePos]);

  const activeStartMs = activeIdx >= 0 ? lyrics[activeIdx]?.time_ms ?? 0 : 0;
  const activeSpanMs = useMemo(() => {
    if (activeIdx < 0 || !lyrics[activeIdx]) return 3600;
    const curStart = lyrics[activeIdx].time_ms;
    const nextStart = lyrics[activeIdx + 1]?.time_ms ?? curStart + 4200;
    return Math.max(900, Math.min(7600, nextStart - curStart));
  }, [lyrics, activeIdx]);

  // True 60fps zero-React-render CSS variable driver for silky molten-light sweep across the active lyric!
  useEffect(() => {
    const node = activeNodeRef.current;
    if (!node || activeIdx < 0) return;

    let raf = 0;
    let cancelled = false;

    const updateSweep = () => {
      if (cancelled || document.hidden) return;
      const anchor = clockAnchorRef.current;
      const elapsedSinceAnchor = isPlaying ? Math.min(450, Math.max(0, performance.now() - anchor.wallMs)) : 0;
      const livePos = anchor.posMs + elapsedSinceAnchor + offsetMs;
      // Start at a crisp minimum 16% glow so the beginning of every line immediately pops!
      const rawPct = (livePos + 160 - activeStartMs) / activeSpanMs;
      const pct = Math.max(0.08, Math.min(1.0, rawPct));
      node.style.setProperty("--line-sweep", `${(pct * 100).toFixed(2)}%`);
      if (isPlaying && pct < 1.0) {
        raf = requestAnimationFrame(updateSweep);
      }
    };

    updateSweep();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [activeIdx, activeStartMs, activeSpanMs, offsetMs, isPlaying, positionMs]);

  const showIntroInterlude =
    lyrics.length > 0 && activeIdx === -1 && lyrics[0].time_ms > 2600;

  const showBridgeInterlude = useMemo(() => {
    if (activeIdx < 0 || !lyrics[activeIdx] || !lyrics[activeIdx + 1]) return false;
    const curStart = lyrics[activeIdx].time_ms;
    const nextStart = lyrics[activeIdx + 1].time_ms;
    const gap = nextStart - curStart;
    return gap > 6800 && effectivePos > curStart + 3600 && effectivePos < nextStart - 900;
  }, [lyrics, activeIdx, effectivePos]);

  // Bulletproof getBoundingClientRect() Critically-Damped Spring Scroll Centering!
  // Locks the active lyric line squarely at the 44% optical focus axis, immune to offsetParent bugs.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || lyrics.length === 0) return;

    let raf = 0;
    let lastNow = performance.now();
    let cancelled = false;

    const computeTargetScroll = (): number | null => {
      const targetIdx = Math.max(0, activeIdx);
      const targetNode = lineRefs.current[targetIdx];
      if (!targetNode) return null;
      const cRect = el.getBoundingClientRect();
      const tRect = targetNode.getBoundingClientRect();
      // Exact offset of targetNode inside scroll content regardless of CSS positioning
      const nodeCenterInContent = el.scrollTop + (tRect.top - cRect.top) + tRect.height * 0.5;
      const focusY = el.clientHeight * 0.44;
      const rawTarget = nodeCenterInContent - focusY;
      return Math.max(0, Math.min(el.scrollHeight - el.clientHeight, rawTarget));
    };

    // Wait 1 paint frame on initial mount/track switch so layout & padding heights are 100% measured
    const startSpring = () => {
      if (cancelled) return;
      const initialTarget = computeTargetScroll();
      if (initialTarget === null) return;

      if (springPosRef.current === null) {
        springPosRef.current = initialTarget;
        el.scrollTop = initialTarget;
        return;
      }

      const tick = (now: number) => {
        if (cancelled) return;
        const dt = Math.min(0.05, Math.max(0.004, (now - lastNow) * 0.001));
        lastNow = now;

        if (now < userScrollPauseUntilRef.current) {
          springPosRef.current = el.scrollTop;
          springVelRef.current = 0;
          return;
        }

        const clampedTarget = computeTargetScroll();
        if (clampedTarget === null) return;

        const stiffness = 72;
        const damping = 17.0;
        const disp = clampedTarget - (springPosRef.current ?? el.scrollTop);
        const acc = disp * stiffness - springVelRef.current * damping;
        springVelRef.current += acc * dt;
        springPosRef.current = (springPosRef.current ?? el.scrollTop) + springVelRef.current * dt;

        if (Math.abs(disp) < 0.45 && Math.abs(springVelRef.current) < 0.45) {
          springPosRef.current = clampedTarget;
          springVelRef.current = 0;
          el.scrollTop = clampedTarget;
          return;
        }
        el.scrollTop = springPosRef.current;
        raf = requestAnimationFrame(tick);
      };

      lastNow = performance.now();
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(startSpring);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [activeIdx, lyrics.length, trackSignature, cinemaMode]);

  const handleUserWheel = () => {
    userScrollPauseUntilRef.current = performance.now() + 3400;
  };

  if (lyrics.length === 0) {
    return (
      <div className="lyrics-instrumental-card minimal-poetic">
        <div className="instrumental-wave" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="instrumental-kicker">INSTRUMENTAL · ACOUSTIC SILENCE</div>
        <div className="instrumental-title">纯音律动 · 静听声光</div>
        <div className="instrumental-desc">
          {moodSubtitle
            ? `当前声学策展：${moodSubtitle}。若此曲有人声，可一键多源匹配时间轴歌词。`
            : "点击下方联网搜索精准时间轴歌词，也可直接拖入 .lrc 歌词文件。"}
        </div>
        <div className="instrumental-actions">
          <button
            className="btn-gallery"
            style={{ height: 36, fontSize: 12.5 }}
            onClick={onAutoMatch}
            disabled={isMatching}
          >
            {isMatching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={13.5} strokeWidth={1.7} />}
            <span>{isMatching ? "正在多源搜索歌词…" : "一键联网匹配歌词"}</span>
          </button>
          <button className="btn-gallery subtle" style={{ height: 36, fontSize: 12.5 }} onClick={onOpenStudio}>
            <Search size={13} />
            <span>手动挑选 / 导入</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`lyrics-stage-shell ${cinemaMode ? "cinema" : ""}`}
      style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%", alignItems: cinemaMode ? "center" : "stretch" }}
    >
      {/* Ultra-quiet hover-revealed action when no inline header owns it */}
      {!hideToolbar && (
        <div className={`lyrics-toolbar ${cinemaMode ? "cinema" : ""}`}>
          <button
            className="lyrics-mini-btn"
            onClick={onOpenStudio}
            title="更换歌词版本、自动对齐歌词进度或更换封面"
          >
            <PenLine size={11.5} strokeWidth={1.65} />
            <span>词 / 封面</span>
          </button>
        </div>
      )}

      {/* Optical Poetry Viewport with Ambient Center Spotlight Stage */}
      <div className={`lyrics-viewport-frame ${cinemaMode ? "cinema" : ""}`}>
        <div className="lyrics-focal-spotlight" aria-hidden="true" />
        <div
          className={`lyrics-panel dof-lyrics ${cinemaMode ? "cinema" : ""}`}
          ref={containerRef}
          onWheel={handleUserWheel}
          onTouchStart={handleUserWheel}
        >
          {showIntroInterlude && (
            <div className={`lyrics-interlude-orbs ${cinemaMode ? "center" : ""}`} aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
          )}

          {lyrics.map((line, idx) => {
            const isActive = idx === activeIdx;
            const delta = activeIdx < 0 ? idx + 1 : idx - activeIdx;
            const dist = Math.abs(delta);
            const isPast = activeIdx >= 0 && delta < 0;
            const dofClass = isActive
              ? "active"
              : dist === 1
                ? isPast
                  ? "past-1"
                  : "next-1"
                : dist === 2
                  ? "near-2"
                  : "far";

            return (
              <div key={`${line.time_ms}-${idx}`}>
                <div
                  ref={(node) => {
                    lineRefs.current[idx] = node;
                    if (isActive) activeNodeRef.current = node;
                  }}
                  className={`lyric-line ${dofClass}`}
                  onClick={() => {
                    userScrollPauseUntilRef.current = 0;
                    onSeek(Math.max(0, line.time_ms - offsetMs));
                  }}
                >
                  {isActive && <span className="lyric-prism-needle" aria-hidden="true" />}
                  <div className="lyric-line-inner">
                    <div className="lyric-text-sweep">{line.text}</div>
                    {line.translation && <div className="lyric-translation">{line.translation}</div>}
                    {isActive && (
                      <div className="lyric-active-thread" aria-hidden="true">
                        <span className="lyric-active-thread-fill" />
                      </div>
                    )}
                  </div>
                </div>

                {isActive && showBridgeInterlude && (
                  <div className={`lyrics-interlude-orbs bridge ${cinemaMode ? "center" : ""}`} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

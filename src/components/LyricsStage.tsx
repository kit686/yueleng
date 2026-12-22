import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Loader2, PenLine, RefreshCw } from "lucide-react";
import type { LyricLine } from "../types/lume";

interface SweepToken {
  text: string;
  isSpace: boolean;
  isBreak: boolean;
  startPct: number;
  lenPct: number;
}

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
const CLOSING_PUNCT_RE = /^[，。！？、；：）》」』】…—·.,!?;:)\]'"”’]+$/;

function charWeight(ch: string): number {
  if (CJK_CHAR_RE.test(ch)) return 1.65;
  if (CLOSING_PUNCT_RE.test(ch)) return 0.52;
  return 1.0;
}

function tokenWeight(text: string): number {
  let w = 0;
  for (const ch of text) {
    w += charWeight(ch);
  }
  return Math.max(0.6, w);
}

/**
 * Splits an active lyric line into wrap-safe reading tokens with cumulative 0..100% offsets.
 * Preserves native browser word-wrapping (Latin words stay intact, CJK wraps per character with
 * closing punctuation attached, whitespace stays literal text nodes) while letting pure CSS
 * sweep the molten-light wavefront strictly sequentially across Line 1 -> Line 2 -> Line 3.
 */
function tokenizeLyricLine(raw: string): SweepToken[] {
  const rawPieces: Array<{ text: string; isSpace: boolean; isBreak: boolean; weight: number }> = [];
  const segments = raw.split(/(\r?\n|[ \t]+)/);

  for (const seg of segments) {
    if (!seg) continue;
    if (/^\r?\n$/.test(seg)) {
      rawPieces.push({ text: "\n", isSpace: false, isBreak: true, weight: 0.45 });
      continue;
    }
    if (/^[ \t]+$/.test(seg)) {
      rawPieces.push({ text: seg, isSpace: true, isBreak: false, weight: 0.35 });
      continue;
    }

    if (CJK_CHAR_RE.test(seg)) {
      const chars = Array.from(seg);
      for (let i = 0; i < chars.length; i++) {
        let piece = chars[i];
        // Keep trailing closing punctuation glued to preceding CJK char (Chinese line-break rule)
        while (i + 1 < chars.length && CLOSING_PUNCT_RE.test(chars[i + 1])) {
          piece += chars[i + 1];
          i++;
        }
        rawPieces.push({ text: piece, isSpace: false, isBreak: false, weight: tokenWeight(piece) });
      }
    } else if (seg.length > 18) {
      // Chunk extraordinarily long unbroken non-CJK tokens so narrow portrait screens never clip
      for (let i = 0; i < seg.length; i += 8) {
        const piece = seg.slice(i, i + 8);
        rawPieces.push({ text: piece, isSpace: false, isBreak: false, weight: tokenWeight(piece) });
      }
    } else {
      rawPieces.push({ text: seg, isSpace: false, isBreak: false, weight: tokenWeight(seg) });
    }
  }

  const totalWeight = rawPieces.reduce((acc, p) => acc + p.weight, 0) || 1;
  let cursor = 0;
  return rawPieces.map((p) => {
    const startPct = (cursor / totalWeight) * 100;
    const lenPct = Math.max(1.2, (p.weight / totalWeight) * 100);
    cursor += p.weight;
    return {
      text: p.text,
      isSpace: p.isSpace,
      isBreak: p.isBreak,
      startPct,
      lenPct,
    };
  });
}

interface LyricsStageProps {
  lyrics: LyricLine[];
  positionMs: number;
  offsetMs: number;
  isPlaying?: boolean;
  isMatching?: boolean;
  moodSubtitle?: string;
  cinemaMode?: boolean;
  hideToolbar?: boolean;
  hudRevealed?: boolean;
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
  cinemaMode = false,
  hideToolbar = false,
  hudRevealed = false,
  onSeek,
  onAutoMatch,
  onOpenStudio,
}: LyricsStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const activeNodeRef = useRef<HTMLDivElement | null>(null);
  const userScrollPauseUntilRef = useRef<number>(0);
  const browseTimerRef = useRef<number | null>(null);
  const [isUserBrowsing, setIsUserBrowsing] = useState(false);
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
      // Smoothly drive both the sequential token wavefront (--line-sweep-num: 3..106) and baseline thread (3%..100%)
      const rawPct = (livePos + 160 - activeStartMs) / activeSpanMs;
      const pct = Math.max(0.03, Math.min(1.06, rawPct));
      node.style.setProperty("--line-sweep", `${(Math.min(1.0, pct) * 100).toFixed(2)}%`);
      node.style.setProperty("--line-sweep-num", (pct * 100).toFixed(2));
      if (isPlaying && pct < 1.06) {
        raf = requestAnimationFrame(updateSweep);
      }
    };

    updateSweep();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [activeIdx, activeStartMs, activeSpanMs, offsetMs, isPlaying, positionMs]);

  const activeTokens = useMemo(() => {
    if (activeIdx < 0 || !lyrics[activeIdx]) return [];
    return tokenizeLyricLine(lyrics[activeIdx].text);
  }, [lyrics, activeIdx]);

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

  const handleUserBrowse = useCallback(() => {
    userScrollPauseUntilRef.current = performance.now() + 3600;
    setIsUserBrowsing(true);
    if (browseTimerRef.current !== null) {
      window.clearTimeout(browseTimerRef.current);
    }
    browseTimerRef.current = window.setTimeout(() => {
      setIsUserBrowsing(false);
      browseTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (browseTimerRef.current !== null) {
        window.clearTimeout(browseTimerRef.current);
      }
    };
  }, []);

  if (lyrics.length === 0) {
    return (
      <div className={`lyrics-empty-whisper ${cinemaMode ? "cinema" : ""}`}>
        <span className="empty-whisper-dot" aria-hidden="true" />
        <span className="empty-whisper-text">
          {isMatching ? "正在匹配歌词…" : "暂无同步歌词"}
        </span>
        <button
          className="empty-whisper-action"
          onClick={(e) => {
            e.stopPropagation();
            onAutoMatch();
          }}
          disabled={isMatching}
        >
          {isMatching ? <Loader2 size={12} className="spin" /> : <RefreshCw size={11.5} strokeWidth={1.7} />}
          <span>匹配</span>
        </button>
        <button
          className="empty-whisper-action subtle"
          onClick={(e) => {
            e.stopPropagation();
            onOpenStudio();
          }}
        >
          <span>手动</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`lyrics-stage-shell ${cinemaMode ? "cinema" : ""}`}
      style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%", alignItems: cinemaMode ? "center" : "stretch" }}
    >
      {/* Tap-to-reveal auto-hiding action when no inline header owns it */}
      {!hideToolbar && (
        <div className={`lyrics-toolbar ${cinemaMode ? "cinema" : ""} ${hudRevealed ? "hud-revealed" : ""}`}>
          <button
            className="lyrics-mini-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStudio();
            }}
            title="更换歌词版本、对齐进度或更换封面"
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
          className={`lyrics-panel dof-lyrics ${cinemaMode ? "cinema" : ""} ${isUserBrowsing ? "user-browsing" : ""}`}
          ref={containerRef}
          onWheel={handleUserBrowse}
          onTouchStart={handleUserBrowse}
          onTouchMove={handleUserBrowse}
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
                  onClick={(e) => {
                    e.stopPropagation();
                    userScrollPauseUntilRef.current = 0;
                    if (browseTimerRef.current !== null) {
                      window.clearTimeout(browseTimerRef.current);
                      browseTimerRef.current = null;
                    }
                    setIsUserBrowsing(false);
                    onSeek(Math.max(0, line.time_ms - offsetMs));
                  }}
                >
                  {isActive && <span className="lyric-prism-needle" aria-hidden="true" />}
                  <div className="lyric-line-inner">
                    <div className="lyric-text-sweep">
                      {isActive
                        ? activeTokens.map((tok, tIdx) =>
                            tok.isBreak ? (
                              <br key={tIdx} />
                            ) : tok.isSpace ? (
                              tok.text
                            ) : (
                              <span
                                key={tIdx}
                                className="lyric-sweep-tok"
                                style={
                                  {
                                    "--tok-start": tok.startPct.toFixed(3),
                                    "--tok-len": tok.lenPct.toFixed(3),
                                  } as CSSProperties
                                }
                              >
                                {tok.text}
                              </span>
                            ),
                          )
                        : line.text}
                    </div>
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

import type { CSSProperties, Ref } from "react";
import { X } from "lucide-react";
import type { TrackToastEvent } from "../types/lume";

interface LiquidTrackToastProps {
  toast: TrackToastEvent | null;
  visible: boolean;
  toastKey: number;
  /** "corner" for background edge-halo desktop corner, "stage" for foreground floating capsule */
  placement?: "corner" | "stage";
  /** Optional dismiss handler (renders top-right × button for both stage and corner toasts) */
  onDismiss?: () => void;
  /** Optional ref to the close button so the background halo overlay can publish its exact hit-test rect */
  closeBtnRef?: Ref<HTMLButtonElement>;
}

/**
 * 乐棱 · Liquid Glass Track Transition Capsule
 * Shared between the transparent click-through Halo Overlay (bottom-right corner)
 * and the main desktop gallery window (top floating pill on track changes).
 */
export function LiquidTrackToast({
  toast,
  visible,
  toastKey,
  placement = "corner",
  onDismiss,
  closeBtnRef,
}: LiquidTrackToastProps) {
  if (!toast) return null;

  return (
    <div
      key={toastKey}
      className={`liquid-track-toast placement-${placement} ${visible ? "visible" : ""}`}
      style={
        {
          "--toast-accent": toast.accent_hex,
          "--toast-secondary": toast.secondary_hex,
        } as CSSProperties
      }
      aria-live="polite"
    >
      {onDismiss && (
        <button
          ref={closeBtnRef}
          type="button"
          className="ltt-close-btn"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          title="立即关闭"
          aria-label="关闭换曲提示"
        >
          <X size={12.5} strokeWidth={2} />
        </button>
      )}
      {/* Animated oblique liquid-glass specular sheen sweep on entrance */}
      <span className="ltt-sheen-sweep" aria-hidden="true" />

      {/* Top optical meniscus highlight arc */}
      <span className="ltt-top-meniscus" aria-hidden="true" />

      {/* Ambient chromatic caustic glow pooled behind album jewel */}
      <span className="ltt-caustic-orb" aria-hidden="true" />

      {/* Left Album Art Crystal Medallion with mini live eq pulse */}
      <div className="ltt-cover-jewel">
        {toast.cover_data ? (
          <img src={toast.cover_data} alt={toast.title} draggable={false} />
        ) : (
          <div className="ltt-prism-glyph" aria-hidden="true">
            <span />
          </div>
        )}
        <div className="ltt-eq-mini" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>

      {/* Right Curated Track Placard */}
      <div className="ltt-body">
        <div className="ltt-kicker-row">
          <span className="ltt-mood-pill">
            <span className="ltt-mood-dot" />
            <span>
              {toast.mood_label_en} · {toast.mood_label_zh}
            </span>
          </span>
          {toast.bpm ? <span className="ltt-bpm">{toast.bpm} BPM</span> : null}
        </div>
        <div className="ltt-title">{toast.title}</div>
        <div className="ltt-artist">
          {toast.artist}
          {toast.album && toast.album !== "单曲集" ? ` · ${toast.album}` : ""}
        </div>
      </div>

      {/* Bottom 3.5s liquid light-thread timer */}
      <div className="ltt-timer-rail" aria-hidden="true">
        <span className="ltt-timer-fill" />
      </div>
    </div>
  );
}

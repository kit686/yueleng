import { useEffect, useRef, useState } from "react";
import { PenLine } from "lucide-react";
import type { AudioTelemetry, Track } from "../types/lume";

interface LiquidVinylDeckProps {
  track: Track | null;
  coverUrl: string | null;
  telemetryRef: React.MutableRefObject<AudioTelemetry>;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  bassPulse: number;
  onSeek: (ms: number) => void;
  onTogglePlay: () => void;
  onOpenStudio?: () => void;
}

/**
 * 乐棱 3.0 · 3D Parallax Smoked Optical Glass Vinyl Deck (B&O / Braun Sculpture Grade)
 * - 3D cursor-responsive perspective tilt with live specular groove light tracking
 * - Translucent optical glass platter cradling rotating album label + physics inertia spin/brake
 * - Click or drag radially across micro-grooves to scrub smoothly; click center label to play/pause
 * - Precision brushed-titanium SVG optical laser tonearm with real cast shadow onto the platter
 */
export function LiquidVinylDeck({
  track,
  coverUrl,
  telemetryRef,
  isPlaying,
  positionMs,
  durationMs,
  bassPulse,
  onSeek,
  onTogglePlay,
  onOpenStudio,
}: LiquidVinylDeckProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const coverImgRef = useRef<HTMLImageElement | null>(null);
  const playingRef = useRef(isPlaying);
  const progressRef = useRef(0);
  const tiltRef = useRef({ rx: 0, ry: 0, targetRx: 0, targetRy: 0 });
  const draggingRef = useRef(false);

  const [hoverProgress, setHoverProgress] = useState<number | null>(null);
  const [tiltCss, setTiltCss] = useState({ rx: 0, ry: 0 });
  const [isPressingIn, setIsPressingIn] = useState(false);

  const effectiveDuration = durationMs || track?.duration_ms || 0;
  const progress = effectiveDuration > 0 ? Math.min(1, Math.max(0, positionMs / effectiveDuration)) : 0;

  playingRef.current = isPlaying;
  progressRef.current = progress;

  // Trigger smooth fresh-pressing entrance WITHOUT ever remounting the <canvas> element!
  useEffect(() => {
    if (!track?.id) return;
    setIsPressingIn(true);
    const timer = window.setTimeout(() => setIsPressingIn(false), 740);
    return () => window.clearTimeout(timer);
  }, [track?.id]);

  useEffect(() => {
    if (!coverUrl) {
      coverImgRef.current = null;
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      coverImgRef.current = img;
    };
    img.src = coverUrl;
  }, [coverUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let angle = 0;
    let omega = 0;
    let lastNow = performance.now();

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      if (document.hidden) return;
      const dt = Math.min(0.05, Math.max(0.004, (now - lastNow) * 0.001));
      lastNow = now;

      const tel = telemetryRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.round(canvas.clientWidth * dpr) || 560;
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }

      // Smooth 3D tilt angle for real-time anisotropic reflection shift
      const tilt = tiltRef.current;
      tilt.rx += (tilt.targetRx - tilt.rx) * Math.min(1, dt * 8.0);
      tilt.ry += (tilt.targetRy - tilt.ry) * Math.min(1, dt * 8.0);

      const cx = size / 2;
      const cy = size / 2;
      ctx.clearRect(0, 0, size, size);

      // Physical rotational inertia: smooth spin-up & damped coast-to-stop
      const targetOmega = playingRef.current ? 0.54 : 0.0;
      omega += (targetOmega - omega) * Math.min(1, dt * (playingRef.current ? 3.2 : 2.1));
      angle = (angle + omega * dt) % (Math.PI * 2);

      const [pR, pG, pB] = tel.active_colors.primary.map((v) => Math.round(v * 255));
      const [sR, sG, sB] = tel.active_colors.secondary.map((v) => Math.round(v * 255));
      const [aR, aG, aB] = tel.active_colors.accent.map((v) => Math.round(v * 255));

      const outerR = size * 0.405;
      const plinthR = outerR * 1.055;
      const grooveOuter = outerR * 0.94;
      const grooveInner = outerR * 0.425;
      const labelR = outerR * 0.395;
      const t = now * 0.001;

      // 0. Sculpted Smoked-Glass Turntable Plinth Ring (B&O machined chassis ring)
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy + size * 0.008, plinthR, 0, Math.PI * 2);
      const plinthGrad = ctx.createLinearGradient(cx - plinthR, cy - plinthR, cx + plinthR, cy + plinthR);
      plinthGrad.addColorStop(0, "rgba(255, 255, 255, 0.24)");
      plinthGrad.addColorStop(0.35, "rgba(18, 22, 34, 0.56)");
      plinthGrad.addColorStop(0.75, "rgba(10, 12, 20, 0.68)");
      plinthGrad.addColorStop(1, `rgba(${aR}, ${aG}, ${aB}, 0.28)`);
      ctx.fillStyle = plinthGrad;
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();
      ctx.restore();

      // 1. Outer 64-band Polar Silk Acoustic Ribbon floating around the glass platter
      ctx.save();
      ctx.beginPath();
      const pts = 128;
      for (let i = 0; i <= pts; i++) {
        const u = i / pts;
        const a = u * Math.PI * 2 - Math.PI / 2;
        const fold = 1 - Math.abs(((u * 2 + t * 0.028) % 2) - 1);
        const spec = tel.spectrum[Math.min(63, Math.floor(fold * 63))] ?? 0;
        const r = plinthR + size * 0.012 + spec * size * 0.052 * (0.9 + tel.bass * 0.45);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(${aR}, ${aG}, ${aB}, ${0.56 + tel.energy * 0.38})`;
      ctx.lineWidth = 1.55 * dpr;
      ctx.shadowColor = `rgba(${sR}, ${sG}, ${sB}, 0.92)`;
      ctx.shadowBlur = 16 * dpr;
      ctx.stroke();
      ctx.restore();

      // 2. Deep floating drop shadow cast beneath the glass vinyl platter
      ctx.save();
      const shX = cx - tilt.ry * 1.1 * dpr;
      const shY = cy + size * 0.026 + tilt.rx * 1.1 * dpr;
      const shadowG = ctx.createRadialGradient(shX, shY, outerR * 0.35, shX, shY, outerR * 1.14);
      shadowG.addColorStop(0, "rgba(0, 0, 0, 0.78)");
      shadowG.addColorStop(0.76, "rgba(0, 0, 0, 0.42)");
      shadowG.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = shadowG;
      ctx.beginPath();
      ctx.arc(shX, shY, outerR * 1.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 3. Smoked Translucent Optical Polycarbonate Vinyl Platter
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.clip();

      const discGrad = ctx.createRadialGradient(cx, cy, labelR * 0.8, cx, cy, outerR);
      discGrad.addColorStop(0, `rgba(${Math.round(pR * 0.42)}, ${Math.round(pG * 0.42)}, ${Math.round(pB * 0.54)}, 0.92)`);
      discGrad.addColorStop(0.52, "rgba(11, 13, 21, 0.88)");
      discGrad.addColorStop(0.90, `rgba(${Math.round(sR * 0.32)}, ${Math.round(sG * 0.32)}, ${Math.round(sB * 0.42)}, 0.82)`);
      discGrad.addColorStop(1, `rgba(${aR}, ${aG}, ${aB}, 0.46)`);
      ctx.fillStyle = discGrad;
      ctx.fillRect(cx - outerR, cy - outerR, outerR * 2, outerR * 2);

      // Dynamic Anisotropic Prism Butterfly Sheen tracking 3D tilt angle!
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.62 + tilt.ry * 0.045 + Math.sin(t * 0.45) * 0.05);
      const sheenG = ctx.createLinearGradient(-outerR, -outerR * 0.35, outerR, outerR * 0.35);
      sheenG.addColorStop(0.0, "rgba(255,255,255,0)");
      sheenG.addColorStop(0.24, `rgba(${sR}, ${sG}, ${sB}, ${0.18 + tel.mid * 0.16})`);
      sheenG.addColorStop(0.45, `rgba(255, 253, 248, ${0.28 + tel.treble * 0.20})`);
      sheenG.addColorStop(0.54, `rgba(${aR}, ${aG}, ${aB}, ${0.26 + tel.chorus_bloom * 0.22})`);
      sheenG.addColorStop(0.76, "rgba(255,255,255,0)");
      ctx.fillStyle = sheenG;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, -0.44, 0.44);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, Math.PI - 0.44, Math.PI + 0.44);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Secondary subtle iridescent chromatic dispersion wing perpendicular to main sheen
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(0.95 - tilt.rx * 0.04);
      const chromaG = ctx.createLinearGradient(-outerR, 0, outerR, 0);
      chromaG.addColorStop(0, "rgba(0,0,0,0)");
      chromaG.addColorStop(0.44, `rgba(110, 215, 255, ${0.09 + tel.treble * 0.08})`);
      chromaG.addColorStop(0.56, `rgba(255, 195, 145, ${0.09 + tel.bass * 0.08})`);
      chromaG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = chromaG;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, -0.22, 0.22);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, Math.PI - 0.22, Math.PI + 0.22);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Precision Concentric Acoustic Micro-Grooves (52 lathe-cut grooves)
      const grooveCount = 52;
      const activeGrooveR = grooveOuter - progressRef.current * (grooveOuter - grooveInner);
      for (let i = 0; i < grooveCount; i++) {
        const frac = i / (grooveCount - 1);
        const r = grooveInner + frac * (grooveOuter - grooveInner);
        const played = r >= activeGrooveR;
        const bin = tel.spectrum[Math.floor(frac * 63)] ?? 0;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = played
          ? `rgba(${aR}, ${aG}, ${aB}, ${0.14 + bin * 0.28})`
          : `rgba(255, 255, 255, ${0.055 + (i % 6 === 0 ? 0.045 : 0)})`;
        ctx.lineWidth = (i % 10 === 0 ? 1.1 : 0.62) * dpr;
        ctx.stroke();
      }

      // Luminous current-position optical laser track groove
      ctx.beginPath();
      ctx.arc(cx, cy, activeGrooveR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${aR}, ${aG}, ${aB}, ${0.82 + tel.bass * 0.18})`;
      ctx.lineWidth = 1.75 * dpr;
      ctx.shadowColor = `rgba(${aR}, ${aG}, ${aB}, 0.95)`;
      ctx.shadowBlur = 12 * dpr;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Rotating Center Album Art Label
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.arc(0, 0, labelR, 0, Math.PI * 2);
      ctx.clip();

      if (coverImgRef.current) {
        const img = coverImgRef.current;
        const side = labelR * 2;
        ctx.drawImage(img, -labelR, -labelR, side, side);
      } else {
        const lGrad = ctx.createLinearGradient(-labelR, -labelR, labelR, labelR);
        lGrad.addColorStop(0, `rgb(${sR}, ${sG}, ${sB})`);
        lGrad.addColorStop(1, `rgb(${pR}, ${pG}, ${pB})`);
        ctx.fillStyle = lGrad;
        ctx.fillRect(-labelR, -labelR, labelR * 2, labelR * 2);
      }

      // Subtle glossy vinyl label varnish sheen + inner typography ring
      const varnish = ctx.createLinearGradient(-labelR, -labelR, labelR, labelR);
      varnish.addColorStop(0, "rgba(255, 255, 255, 0.22)");
      varnish.addColorStop(0.45, "rgba(255, 255, 255, 0)");
      varnish.addColorStop(1, "rgba(0, 0, 0, 0.24)");
      ctx.fillStyle = varnish;
      ctx.fillRect(-labelR, -labelR, labelR * 2, labelR * 2);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.34)";
      ctx.lineWidth = 1.2 * dpr;
      ctx.beginPath();
      ctx.arc(0, 0, labelR * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Machined Titanium Center Spindle Cap
      ctx.beginPath();
      ctx.arc(cx, cy, labelR * 0.145, 0, Math.PI * 2);
      ctx.fillStyle = "#0a0c12";
      ctx.fill();
      ctx.strokeStyle = `rgba(${aR}, ${aG}, ${aB}, 0.85)`;
      ctx.lineWidth = 1.45 * dpr;
      ctx.stroke();

      const pinGrad = ctx.createRadialGradient(
        cx - labelR * 0.02,
        cy - labelR * 0.02,
        0,
        cx,
        cy,
        labelR * 0.068,
      );
      pinGrad.addColorStop(0, "#ffffff");
      pinGrad.addColorStop(0.6, "#dfd8cc");
      pinGrad.addColorStop(1, "#6c7280");
      ctx.beginPath();
      ctx.arc(cx, cy, labelR * 0.068, 0, Math.PI * 2);
      ctx.fillStyle = pinGrad;
      ctx.fill();

      ctx.restore(); // end disc clip

      // Crisp crystal bevel Fresnel rim around outer glass vinyl edge
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      const rimGrad = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
      rimGrad.addColorStop(0, `rgba(255, 255, 255, ${0.42 + tel.treble * 0.26})`);
      rimGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.08)");
      rimGrad.addColorStop(1, `rgba(${aR}, ${aG}, ${aB}, 0.45)`);
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 1.45 * dpr;
      ctx.stroke();

      // 4. Precision Optical Laser Stylus Spark right where the beam kisses the active groove
      if (playingRef.current) {
        const contactAngle = 0.22 + progressRef.current * 0.20;
        const lx = cx + Math.cos(contactAngle) * activeGrooveR;
        const ly = cy + Math.sin(contactAngle) * activeGrooveR;
        const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, 20 * dpr);
        lg.addColorStop(0, "rgba(255, 255, 255, 0.98)");
        lg.addColorStop(0.28, `rgba(${aR}, ${aG}, ${aB}, 0.82)`);
        lg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(lx, ly, 20 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [telemetryRef]);

  const computeGrooveProgress = (clientX: number, clientY: number, rect: DOMRect): number | null => {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    const outerR = rect.width * 0.405 * 0.94;
    const innerR = rect.width * 0.405 * 0.425;
    if (dist < innerR * 0.86 || dist > outerR * 1.05) return null;
    const clamped = Math.min(outerR, Math.max(innerR, dist));
    return (outerR - clamped) / (outerR - innerR);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(rect.width, 1) - 0.5;
    const ny = (e.clientY - rect.top) / Math.max(rect.height, 1) - 0.5;
    const targetRx = -ny * 13;
    const targetRy = nx * 13;
    tiltRef.current.targetRx = targetRx;
    tiltRef.current.targetRy = targetRy;
    setTiltCss({ rx: targetRx, ry: targetRy });

    const p = computeGrooveProgress(e.clientX, e.clientY, rect);
    setHoverProgress(p);
    if (draggingRef.current && p !== null && effectiveDuration > 0) {
      onSeek(p * effectiveDuration);
    }
  };

  const handlePointerLeave = () => {
    tiltRef.current.targetRx = 0;
    tiltRef.current.targetRy = 0;
    setTiltCss({ rx: 0, ry: 0 });
    setHoverProgress(null);
    draggingRef.current = false;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dist = Math.hypot(e.clientX - cx, e.clientY - cy);
    const labelR = rect.width * 0.405 * 0.395;
    if (dist <= labelR) {
      onTogglePlay();
      return;
    }
    const p = computeGrooveProgress(e.clientX, e.clientY, rect);
    if (p !== null && effectiveDuration > 0) {
      draggingRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      onSeek(p * effectiveDuration);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) {
      draggingRef.current = false;
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
  };

  // Tonearm sweeps smoothly from outer groove (12deg) -> inner groove (36deg); rests at 2deg when paused
  const armRotationDeg = isPlaying ? 12 + progress * 24 : 2;

  return (
    <div
      className={`vinyl-deck-wrap ${isPressingIn ? "vinyl-pressing-enter" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      style={{
        transform: `perspective(1100px) rotateX(${tiltCss.rx.toFixed(2)}deg) rotateY(${tiltCss.ry.toFixed(2)}deg) scale(${(1 + bassPulse * 0.022).toFixed(4)})`,
      }}
      title="点击或拖拽唱片沟槽可任意调进度 · 点击中心圆标播放/暂停"
    >
      <canvas ref={canvasRef} className="vinyl-deck-canvas" />

      {/* Precision Industrial-Design SVG Brushed-Titanium Tonearm + Cast Platter Shadow */}
      <div
        className={`vinyl-tonearm-svg-wrap ${isPlaying ? "engaged" : ""}`}
        style={{ transform: `rotate(${armRotationDeg.toFixed(2)}deg)` }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 110 280" className="vinyl-tonearm-svg">
          <defs>
            <linearGradient id="tiArmGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#525866" />
              <stop offset="42%" stopColor="#f5f1e8" />
              <stop offset="68%" stopColor="#a7adb9" />
              <stop offset="100%" stopColor="#3c424f" />
            </linearGradient>
            <radialGradient id="tiPivotGrad" cx="35%" cy="32%" r="70%">
              <stop offset="0%" stopColor="#faf7f0" />
              <stop offset="46%" stopColor="#777e8d" />
              <stop offset="85%" stopColor="#262b36" />
              <stop offset="100%" stopColor="#12141c" />
            </radialGradient>
            <linearGradient id="tiHeadGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.88)" />
              <stop offset="50%" stopColor="rgba(128,136,154,0.9)" />
              <stop offset="100%" stopColor="rgba(34,38,50,0.95)" />
            </linearGradient>
            <filter id="armShadow" x="-30%" y="-10%" width="180%" height="140%">
              <feDropShadow dx="7" dy="14" stdDeviation="6" floodColor="#000000" floodOpacity="0.62" />
            </filter>
          </defs>

          <g filter="url(#armShadow)">
            {/* Counterweight cylinder behind gimbal */}
            <rect x="49" y="6" width="18" height="24" rx="5" fill="url(#tiArmGrad)" stroke="rgba(255,255,255,0.35)" strokeWidth="0.9" />
            <rect x="52" y="13" width="12" height="2.2" rx="1" fill="rgba(20,24,32,0.55)" />

            {/* Machined Dual-Ring Gimbal Bearing */}
            <circle cx="58" cy="48" r="21" fill="url(#tiPivotGrad)" stroke="rgba(255,255,255,0.36)" strokeWidth="1.2" />
            <circle cx="58" cy="48" r="13" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="0.9" />
            <circle cx="58" cy="48" r="5.2" fill="#f3efe6" />

            {/* S-Curved Brushed Titanium Tonearm Tube */}
            <path
              d="M 58 66 L 58 176 C 58 206, 48 224, 34 242"
              fill="none"
              stroke="url(#tiArmGrad)"
              strokeWidth="5.2"
              strokeLinecap="round"
            />
            {/* Hairline specular highlight along arm tube */}
            <path
              d="M 57 68 L 57 175 C 57 204, 47 222, 33 240"
              fill="none"
              stroke="rgba(255,255,255,0.68)"
              strokeWidth="1.1"
              strokeLinecap="round"
            />

            {/* Optical Laser Cartridge Headshell */}
            <g transform="translate(27, 246) rotate(33)">
              <rect
                x="-9.5"
                y="-15"
                width="19"
                height="32"
                rx="5"
                fill="url(#tiHeadGrad)"
                stroke="rgba(255,255,255,0.48)"
                strokeWidth="1"
              />
              {/* Finger lift */}
              <path d="M 9.5 -3 L 18 -7" stroke="rgba(242,238,230,0.75)" strokeWidth="2.1" strokeLinecap="round" />
              {/* Glowing Optical Laser Stylus Jewel */}
              <circle
                cx="0"
                cy="11"
                r="3.6"
                className="tonearm-svg-laser"
              />
            </g>
          </g>
        </svg>
      </div>

      {hoverProgress !== null && (
        <div className="vinyl-groove-hint">
          落针定位 · {Math.round(hoverProgress * 100)}%
        </div>
      )}

      {track && onOpenStudio && (
        <button
          className="vinyl-curate-btn"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenStudio();
          }}
        >
          <PenLine size={11.5} strokeWidth={1.65} />
          <span>封面与歌词</span>
        </button>
      )}
    </div>
  );
}

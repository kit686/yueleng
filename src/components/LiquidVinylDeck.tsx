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
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const coverImgRef = useRef<HTMLImageElement | null>(null);
  const playingRef = useRef(isPlaying);
  const progressRef = useRef(0);
  const bassPulseRef = useRef(bassPulse);
  const tiltRef = useRef({ rx: 0, ry: 0, targetRx: 0, targetRy: 0 });
  const draggingRef = useRef(false);

  const [hoverProgress, setHoverProgress] = useState<number | null>(null);
  const [isPressingIn, setIsPressingIn] = useState(false);

  const effectiveDuration = durationMs || track?.duration_ms || 0;
  const progress = effectiveDuration > 0 ? Math.min(1, Math.max(0, positionMs / effectiveDuration)) : 0;

  playingRef.current = isPlaying;
  progressRef.current = progress;
  bassPulseRef.current = bassPulse;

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

      // Smooth 3D spring tilt + punchy bass-kick physical breathing directly on DOM transform (ZERO React re-renders!)
      const tilt = tiltRef.current;
      tilt.rx += (tilt.targetRx - tilt.rx) * Math.min(1, dt * 8.5);
      tilt.ry += (tilt.targetRy - tilt.ry) * Math.min(1, dt * 8.5);
      const subKick = playingRef.current
        ? Math.max(tel.spectrum[0] ?? 0, tel.spectrum[1] ?? 0, tel.spectrum[2] ?? 0, tel.bass)
        : 0;
      if (wrapRef.current) {
        const sc = 1 + (subKick * 0.044 + bassPulseRef.current * 0.024);
        wrapRef.current.style.transform = `perspective(1100px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
      }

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

      const outerR = size * 0.402;
      const plinthR = outerR * 1.062;
      const grooveOuter = outerR * 0.935;
      const grooveInner = outerR * 0.428;
      const labelR = outerR * 0.395;
      const t = now * 0.001;

      // 0. Sculpted B&O Machined Anodized Chassis Plinth + Rotating Stroboscopic Precision Dots
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy + size * 0.007, plinthR, 0, Math.PI * 2);
      const plinthGrad = ctx.createLinearGradient(cx - plinthR, cy - plinthR, cx + plinthR, cy + plinthR);
      plinthGrad.addColorStop(0, "rgba(255, 255, 255, 0.26)");
      plinthGrad.addColorStop(0.28, "rgba(22, 26, 38, 0.62)");
      plinthGrad.addColorStop(0.72, "rgba(9, 11, 18, 0.74)");
      plinthGrad.addColorStop(1, `rgba(${aR}, ${aG}, ${aB}, 0.30)`);
      ctx.fillStyle = plinthGrad;
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.20)";
      ctx.lineWidth = 1.15 * dpr;
      ctx.stroke();

      // Horological / Technics-style 72 precision stroboscopic index dots rotating with platter inertia!
      const strobeR = (outerR + plinthR) * 0.502;
      for (let i = 0; i < 72; i++) {
        const a = angle + (i / 72) * Math.PI * 2;
        const sx = cx + Math.cos(a) * strobeR;
        const sy = cy + Math.sin(a) * strobeR;
        const isMajor = i % 6 === 0;
        const lightCatch = 0.22 + 0.52 * Math.max(0, Math.cos(a + 0.78 - tilt.ry * 0.06));
        ctx.fillStyle = isMajor
          ? `rgba(255, 252, 245, ${lightCatch.toFixed(2)})`
          : `rgba(255, 255, 255, ${(lightCatch * 0.46).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, (isMajor ? 1.45 : 0.85) * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 1. Silky Dual-Filament Prismatic Polar Acoustic Ribbon floating around the machined plinth
      const pts = 96;
      const drawPolarSilk = (radiusShift: number, phaseOffset: number, stroke: string, width: number, blur: number) => {
        const coords: [number, number][] = [];
        for (let i = 0; i < pts; i++) {
          const u = i / pts;
          const a = u * Math.PI * 2 - Math.PI / 2;
          const fold = 1 - Math.abs(((u * 2 + t * 0.024 + phaseOffset) % 2) - 1);
          const idxF = fold * 62;
          const i0 = Math.floor(idxF);
          const frac = idxF - i0;
          const sM = tel.spectrum[Math.max(0, i0 - 1)] ?? 0;
          const s0 = tel.spectrum[i0] ?? 0;
          const sP = tel.spectrum[Math.min(63, i0 + 1)] ?? 0;
          const specSmooth = sM * 0.25 + (s0 * (1 - frac) + sP * frac) * 0.5 + sP * 0.25;
          const idleWave = playingRef.current ? 0 : 0.045 + 0.03 * Math.sin(a * 4 + t * 1.4);
          const amp = Math.max(specSmooth, idleWave);
          const r = plinthR + size * (0.013 + radiusShift) + amp * size * 0.068 * (0.85 + subKick * 0.65);
          coords.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < pts; i++) {
          const p0 = coords[i];
          const p1 = coords[(i + 1) % pts];
          const midX = (p0[0] + p1[0]) * 0.5;
          const midY = (p0[1] + p1[1]) * 0.5;
          if (i === 0) {
            const pPrev = coords[pts - 1];
            ctx.moveTo((pPrev[0] + p0[0]) * 0.5, (pPrev[1] + p0[1]) * 0.5);
          }
          ctx.quadraticCurveTo(p0[0], p0[1], midX, midY);
        }
        ctx.closePath();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width * dpr;
        if (blur > 0) {
          ctx.shadowColor = stroke;
          ctx.shadowBlur = blur * dpr;
        }
        ctx.stroke();
        ctx.restore();
      };

      // Subtle cool/warm prismatic ghost filament + luminous main pearl-accent silk filament
      drawPolarSilk(0.004, 0.03, `rgba(${sR}, ${sG}, ${sB}, ${0.32 + tel.mid * 0.28})`, 1.05, 8);
      drawPolarSilk(0.0, 0.0, `rgba(${Math.min(255, aR + 40)}, ${Math.min(255, aG + 40)}, ${Math.min(255, aB + 40)}, ${0.58 + tel.energy * 0.36})`, 1.45, 14);

      // 2. Deep floating drop shadow cast beneath the glass vinyl platter
      ctx.save();
      const shX = cx - tilt.ry * 1.2 * dpr;
      const shY = cy + size * 0.028 + tilt.rx * 1.2 * dpr;
      const shadowG = ctx.createRadialGradient(shX, shY, outerR * 0.32, shX, shY, outerR * 1.15);
      shadowG.addColorStop(0, "rgba(0, 0, 0, 0.80)");
      shadowG.addColorStop(0.74, "rgba(0, 0, 0, 0.44)");
      shadowG.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = shadowG;
      ctx.beginPath();
      ctx.arc(shX, shY, outerR * 1.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 3. Smoked Translucent Optical Polycarbonate Vinyl Platter
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.clip();

      const discGrad = ctx.createRadialGradient(cx - tilt.ry * 2.5, cy - tilt.rx * 2.5, labelR * 0.72, cx, cy, outerR);
      discGrad.addColorStop(0, `rgba(${Math.round(pR * 0.48)}, ${Math.round(pG * 0.48)}, ${Math.round(pB * 0.58)}, 0.94)`);
      discGrad.addColorStop(0.48, "rgba(9, 11, 18, 0.90)");
      discGrad.addColorStop(0.86, `rgba(${Math.round(sR * 0.34)}, ${Math.round(sG * 0.34)}, ${Math.round(sB * 0.44)}, 0.84)`);
      discGrad.addColorStop(1, `rgba(${aR}, ${aG}, ${aB}, 0.50)`);
      ctx.fillStyle = discGrad;
      ctx.fillRect(cx - outerR, cy - outerR, outerR * 2, outerR * 2);

      // Multi-Harmonic Anisotropic Butterfly Specular + Micro-Groove Diffraction Prism Sheen!
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.62 + tilt.ry * 0.052 + Math.sin(t * 0.42) * 0.05);
      const sheenG = ctx.createLinearGradient(-outerR, -outerR * 0.38, outerR, outerR * 0.38);
      sheenG.addColorStop(0.0, "rgba(255,255,255,0)");
      sheenG.addColorStop(0.22, `rgba(${sR}, ${sG}, ${sB}, ${0.20 + tel.mid * 0.16})`);
      sheenG.addColorStop(0.43, `rgba(255, 253, 248, ${0.32 + tel.treble * 0.22})`);
      sheenG.addColorStop(0.50, `rgba(175, 232, 255, ${0.22 + tel.treble * 0.18})`);
      sheenG.addColorStop(0.57, `rgba(${aR}, ${aG}, ${aB}, ${0.28 + tel.chorus_bloom * 0.22})`);
      sheenG.addColorStop(0.78, "rgba(255,255,255,0)");
      ctx.fillStyle = sheenG;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, -0.46, 0.46);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, Math.PI - 0.46, Math.PI + 0.46);
      ctx.closePath();
      ctx.fill();

      // Razor-sharp inner specular core ribbon inside the butterfly wing
      ctx.fillStyle = `rgba(255, 252, 246, ${0.14 + tel.treble * 0.12})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, -0.10, 0.10);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, Math.PI - 0.10, Math.PI + 0.10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Secondary subtle diffraction-grating prismatic wing perpendicular to main butterfly
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(0.95 - tilt.rx * 0.048);
      const chromaG = ctx.createLinearGradient(-outerR, 0, outerR, 0);
      chromaG.addColorStop(0, "rgba(0,0,0,0)");
      chromaG.addColorStop(0.38, `rgba(120, 218, 255, ${0.11 + tel.treble * 0.10})`);
      chromaG.addColorStop(0.50, `rgba(218, 185, 255, ${0.09 + tel.mid * 0.09})`);
      chromaG.addColorStop(0.62, `rgba(255, 200, 152, ${0.11 + tel.bass * 0.10})`);
      chromaG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = chromaG;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, -0.24, 0.24);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, outerR, Math.PI - 0.24, Math.PI + 0.24);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Precision Concentric Acoustic Micro-Grooves (68 lathe-cut grooves with realistic LP track bands!)
      const grooveCount = 68;
      const activeGrooveR = grooveOuter - progressRef.current * (grooveOuter - grooveInner);
      for (let i = 0; i < grooveCount; i++) {
        const frac = i / (grooveCount - 1);
        const r = grooveInner + frac * (grooveOuter - grooveInner);
        // Realistic glossy track-divider pause bands at 28%, 58%, 84%
        const isBandGap = i === 19 || i === 39 || i === 57;
        const played = r >= activeGrooveR;
        const bin = tel.spectrum[Math.floor(frac * 63)] ?? 0;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        if (isBandGap) {
          ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
          ctx.lineWidth = 1.25 * dpr;
        } else {
          ctx.strokeStyle = played
            ? `rgba(${aR}, ${aG}, ${aB}, ${0.13 + bin * 0.28})`
            : `rgba(255, 255, 255, ${0.048 + (i % 7 === 0 ? 0.042 : 0)})`;
          ctx.lineWidth = (i % 12 === 0 ? 0.95 : 0.56) * dpr;
        }
        ctx.stroke();
      }

      // Luminous current-position optical laser track groove (with subtle harmonic shimmer)
      ctx.beginPath();
      ctx.arc(cx, cy, activeGrooveR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${Math.min(255, aR + 45)}, ${Math.min(255, aG + 45)}, ${Math.min(255, aB + 45)}, ${0.86 + tel.bass * 0.14})`;
      ctx.lineWidth = 1.65 * dpr;
      ctx.shadowColor = `rgba(${aR}, ${aG}, ${aB}, 0.96)`;
      ctx.shadowBlur = 13 * dpr;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Rotating Center Album Art Label sealed under Curved Sapphire-Crystal Dome Lens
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

      // Inner typography hairline ring spinning with the vinyl label
      ctx.strokeStyle = "rgba(255, 255, 255, 0.30)";
      ctx.lineWidth = 1.05 * dpr;
      ctx.beginPath();
      ctx.arc(0, 0, labelR * 0.91, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Stationary Curved Sapphire-Crystal Lens Dome Reflection (responds to 3D tilt, stays aligned with room skylight!)
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, labelR, 0, Math.PI * 2);
      ctx.clip();
      const domeX = cx - labelR * 0.34 - tilt.ry * 2.2;
      const domeY = cy - labelR * 0.38 - tilt.rx * 2.2;
      const domeSpec = ctx.createRadialGradient(domeX, domeY, 0, domeX, domeY, labelR * 1.15);
      domeSpec.addColorStop(0, "rgba(255, 255, 255, 0.28)");
      domeSpec.addColorStop(0.32, "rgba(255, 255, 255, 0.06)");
      domeSpec.addColorStop(0.75, "rgba(0, 0, 0, 0.04)");
      domeSpec.addColorStop(1, "rgba(0, 0, 0, 0.34)");
      ctx.fillStyle = domeSpec;
      ctx.fillRect(cx - labelR, cy - labelR, labelR * 2, labelR * 2);
      ctx.restore();

      // Crisp chamfered bezel ring framing the sapphire center label
      ctx.beginPath();
      ctx.arc(cx, cy, labelR, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.26)";
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      // Machined Titanium Center Spindle Cap with knurled inner bezel
      ctx.beginPath();
      ctx.arc(cx, cy, labelR * 0.15, 0, Math.PI * 2);
      ctx.fillStyle = "#0a0c12";
      ctx.fill();
      ctx.strokeStyle = `rgba(${aR}, ${aG}, ${aB}, 0.85)`;
      ctx.lineWidth = 1.35 * dpr;
      ctx.stroke();

      const pinGrad = ctx.createRadialGradient(
        cx - labelR * 0.024,
        cy - labelR * 0.024,
        0,
        cx,
        cy,
        labelR * 0.072,
      );
      pinGrad.addColorStop(0, "#ffffff");
      pinGrad.addColorStop(0.58, "#e2dcd0");
      pinGrad.addColorStop(1, "#5e6574");
      ctx.beginPath();
      ctx.arc(cx, cy, labelR * 0.072, 0, Math.PI * 2);
      ctx.fillStyle = pinGrad;
      ctx.fill();

      ctx.restore(); // end disc clip

      // Double-Chamfered Crystal Optical Glass Outer Rim (physical edge thickness tracking 3D tilt!)
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      const rimGrad = ctx.createLinearGradient(
        cx - outerR + tilt.ry * 4,
        cy - outerR + tilt.rx * 4,
        cx + outerR - tilt.ry * 4,
        cy + outerR - tilt.rx * 4,
      );
      rimGrad.addColorStop(0, `rgba(255, 255, 255, ${0.52 + tel.treble * 0.26})`);
      rimGrad.addColorStop(0.32, "rgba(185, 225, 255, 0.16)");
      rimGrad.addColorStop(0.62, "rgba(255, 255, 255, 0.06)");
      rimGrad.addColorStop(1, `rgba(${aR}, ${aG}, ${aB}, 0.56)`);
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 1.8 * dpr;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, outerR - 2.6 * dpr, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.11)";
      ctx.lineWidth = 0.8 * dpr;
      ctx.stroke();

      // 4. Precision Optical Laser Stylus Reading Spark + Tangential Groove Micro-Arc
      if (playingRef.current) {
        const contactAngle = 0.22 + progressRef.current * 0.20;
        const lx = cx + Math.cos(contactAngle) * activeGrooveR;
        const ly = cy + Math.sin(contactAngle) * activeGrooveR;

        // Luminous tangential laser read-arc hugging the active groove right under the stylus
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, activeGrooveR, contactAngle - 0.18, contactAngle + 0.18);
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.72 + tel.treble * 0.25})`;
        ctx.lineWidth = 2.2 * dpr;
        ctx.shadowColor = `rgba(${aR}, ${aG}, ${aB}, 1)`;
        ctx.shadowBlur = 14 * dpr;
        ctx.stroke();
        ctx.restore();

        const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, 22 * dpr);
        lg.addColorStop(0, "rgba(255, 255, 255, 0.98)");
        lg.addColorStop(0.24, `rgba(${aR}, ${aG}, ${aB}, 0.86)`);
        lg.addColorStop(0.62, `rgba(${sR}, ${sG}, ${sB}, 0.26)`);
        lg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.arc(lx, ly, 22 * dpr, 0, Math.PI * 2);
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
    tiltRef.current.targetRx = -ny * 13;
    tiltRef.current.targetRy = nx * 13;

    const p = computeGrooveProgress(e.clientX, e.clientY, rect);
    setHoverProgress(p);
    if (draggingRef.current && p !== null && effectiveDuration > 0) {
      onSeek(p * effectiveDuration);
    }
  };

  const handlePointerLeave = () => {
    tiltRef.current.targetRx = 0;
    tiltRef.current.targetRy = 0;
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
      ref={wrapRef}
      className={`vinyl-deck-wrap ${coverUrl ? "has-lp-sleeve" : ""} ${isPressingIn ? "vinyl-pressing-enter" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      title="点击或拖拽唱片沟槽可任意调进度 · 点击中心圆标播放/暂停"
    >
      {/* Tactile 12-inch Gatefold LP Album Sleeve peeking behind the smoked-glass platter */}
      {track && coverUrl && (
        <button
          type="button"
          className="vinyl-lp-sleeve"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenStudio?.();
          }}
          title={`${track.title} · 点击更换封面或匹配歌词`}
        >
          <img src={coverUrl} alt={track.title} draggable={false} />
          <span className="vinyl-lp-spine" aria-hidden="true" />
          <span className="vinyl-lp-ringwear" aria-hidden="true" />
          <span className="vinyl-lp-sheen" aria-hidden="true" />
        </button>
      )}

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

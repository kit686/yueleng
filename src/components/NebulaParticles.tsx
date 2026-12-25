import { useEffect, useRef } from "react";
import type { VisualSpaceId } from "../shaders/prismSpaces";
import type { AudioTelemetry } from "../types/lume";

interface NebulaParticlesProps {
  telemetryRef: React.MutableRefObject<AudioTelemetry>;
  space: VisualSpaceId;
}

interface StarParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  phase: number;
  band: number;
  tint: number; // 0 = secondary, 1 = accent, 2 = warm ivory spark
}

function paintBokehSprite(canvas: HTMLCanvasElement, r: number, g: number, b: number, withStarGlint = false) {
  const s = canvas.width;
  const half = s / 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, s, s);

  // Authentic camera-lens optical bokeh disc: glowing pearl center + subtle spherical-aberration aperture halo
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, `rgba(255, 253, 248, 0.94)`);
  grad.addColorStop(0.18, `rgba(${r}, ${g}, ${b}, 0.78)`);
  grad.addColorStop(0.48, `rgba(${r}, ${g}, ${b}, 0.22)`);
  grad.addColorStop(0.72, `rgba(${r}, ${g}, ${b}, 0.16)`);
  grad.addColorStop(0.84, `rgba(${r}, ${g}, ${b}, 0.04)`);
  grad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  // Delicate 4-point optical diffraction star-cross on ivory diamond motes
  if (withStarGlint) {
    ctx.save();
    ctx.translate(half, half);
    const drawRay = (rot: number) => {
      ctx.save();
      ctx.rotate(rot);
      const rg = ctx.createLinearGradient(-half * 0.85, 0, half * 0.85, 0);
      rg.addColorStop(0, "rgba(255, 255, 255, 0)");
      rg.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, 0.42)`);
      rg.addColorStop(0.5, "rgba(255, 255, 255, 0.88)");
      rg.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.42)`);
      rg.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = rg;
      ctx.fillRect(-half * 0.85, -0.8, half * 1.7, 1.6);
      ctx.restore();
    };
    drawRay(0);
    drawRay(Math.PI / 2);
    ctx.restore();
  }
}

/**
 * Ultra-Lightweight Sprite-Cached 3D Depth-of-Field Bokeh Particle Field
 * - Pre-renders 3 tiny 32x32 offscreen bokeh sprites (ZERO per-frame createRadialGradient heap churn!)
 * - Auto-pauses when document is hidden or in "monolith" fluted-glass space
 */
export function NebulaParticles({ telemetryRef, space }: NebulaParticlesProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spaceRef = useRef(space);
  const mouseRef = useRef({ x: 0.5, y: 0.5 });

  spaceRef.current = space;

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      mouseRef.current.x = e.clientX / (window.innerWidth || 1);
      mouseRef.current.y = e.clientY / (window.innerHeight || 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const MAX_COUNT = 136;
    const particles: StarParticle[] = Array.from({ length: MAX_COUNT }, (_, i) => ({
      x: (Math.random() - 0.5) * 2.2,
      y: (Math.random() - 0.5) * 1.4,
      z: Math.random() * 1.6 + 0.15,
      vx: 0,
      vy: 0,
      vz: -(0.04 + Math.random() * 0.08),
      size: 0.9 + Math.random() * 2.4,
      phase: Math.random() * Math.PI * 2,
      band: i % 64,
      tint: i % 5 === 0 ? 2 : i % 2,
    }));

    // 3 reusable 48x48 cached offscreen optical bokeh sprite canvases (zero per-frame allocation!)
    const sprites = [0, 1, 2].map(() => {
      const c = document.createElement("canvas");
      c.width = 48;
      c.height = 48;
      return c;
    });
    paintBokehSprite(sprites[2], 255, 250, 242, true);
    let lastTintKey = "";

    let raf = 0;
    let lastDraw = 0;
    let lastNow = performance.now();

    const resize = () => {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw < 2 || ch < 2) return;
      const w = Math.max(1, Math.floor(cw));
      const h = Math.max(1, Math.floor(ch));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden) return;

      const mode = spaceRef.current;
      const isMobile = window.innerWidth <= 820;
      // Keep Listening Room (vinyl) & Turrell Cathedral (monolith) spotless; on mobile only run bokeh in nebula for silky FPS
      if (mode === "monolith" || mode === "vinyl" || (isMobile && mode !== "nebula")) {
        if (lastDraw !== -1) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          lastDraw = -1;
        }
        return;
      }

      const tel = telemetryRef.current;
      // Mobile nebula runs at efficient 30fps / 46 particles; desktop runs 45fps / 112 particles
      const minInterval = isMobile
        ? (tel.is_playing ? 32 : 48)
        : mode === "nebula"
          ? (tel.fps_target <= 30 || !tel.is_playing ? 34 : 20)
          : 40;
      if (lastDraw > 0 && now - lastDraw < minInterval) return;

      const dt = Math.min(0.05, Math.max(0.005, (now - lastNow) * 0.001));
      lastNow = now;
      lastDraw = now;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const q = (v: number) => Math.round((v * 255) / 8) * 8;
      const sR = q(tel.active_colors.secondary[0]);
      const sG = q(tel.active_colors.secondary[1]);
      const sB = q(tel.active_colors.secondary[2]);
      const aR = q(tel.active_colors.accent[0]);
      const aG = q(tel.active_colors.accent[1]);
      const aB = q(tel.active_colors.accent[2]);
      const tintKey = `${sR},${sG},${sB}|${aR},${aG},${aB}`;
      if (tintKey !== lastTintKey) {
        lastTintKey = tintKey;
        paintBokehSprite(sprites[0], sR, sG, sB);
        paintBokehSprite(sprites[1], aR, aG, aB);
      }

      const activeCount = isMobile ? 46 : mode === "nebula" ? 108 : 26;
      const speedBoost = mode === "nebula"
        ? 1.0 + tel.bass * 3.0 + tel.energy * 1.5
        : 0.30 + tel.energy * 0.55;

      const sharedTilt = (window as unknown as { __yuelengParallax?: { x: number; y: number } }).__yuelengParallax;
      const pxRef = sharedTilt ? sharedTilt.x : mouseRef.current.x;
      const pyRef = sharedTilt ? 1.0 - sharedTilt.y : mouseRef.current.y;
      const mx = (pxRef - 0.5) * 1.5;
      const my = (pyRef - 0.5) * 1.0;
      const t = now * 0.001;

      ctx.globalCompositeOperation = "lighter";

      for (let i = 0; i < activeCount; i++) {
        const pt = particles[i];
        const specVal = tel.spectrum[pt.band] ?? 0;

        const swirlAngle = Math.sin(pt.y * 2.4 + t * 0.45 + pt.phase) + Math.cos(pt.x * 2.1 - t * 0.35);
        const ax = Math.cos(swirlAngle) * (mode === "nebula" ? 0.24 : 0.08);
        const ay = Math.sin(swirlAngle) * (mode === "nebula" ? 0.18 : 0.08) - (mode === "nebula" ? 0.0 : 0.04);

        const dx = mx - pt.x;
        const dy = my - pt.y;
        const distSq = dx * dx + dy * dy + 0.18;
        const pull = (mode === "nebula" ? 0.055 : 0.025) / distSq;

        pt.vx = pt.vx * 0.92 + (ax + dx * pull) * dt * (1.2 + specVal * 2.0);
        pt.vy = pt.vy * 0.92 + (ay + dy * pull) * dt * (1.2 + specVal * 2.0);

        pt.x += pt.vx * speedBoost;
        pt.y += pt.vy * speedBoost;
        pt.z += pt.vz * dt * speedBoost;

        if (pt.z < 0.12 || Math.abs(pt.x) > 1.7 || Math.abs(pt.y) > 1.2) {
          pt.x = (Math.random() - 0.5) * 2.2;
          pt.y = (Math.random() - 0.5) * 1.3;
          pt.z = 1.45 + Math.random() * 0.5;
          pt.vx = 0;
          pt.vy = 0;
        }

        const invZ = 1.0 / Math.max(pt.z, 0.12);
        const sx = w * 0.5 + pt.x * invZ * w * 0.42;
        const sy = h * 0.5 + pt.y * invZ * h * 0.42;
        if (sx < -32 || sx > w + 32 || sy < -32 || sy > h + 32) continue;

        const dofBlur = Math.abs(pt.z - 0.65);
        const rad = Math.min(16, pt.size * invZ * (0.95 + specVal * 1.0 + dofBlur * 0.65));
        const twinkle = 0.55 + 0.45 * Math.sin(t * 2.6 + pt.phase);
        const depthFade = Math.min(1, (1.85 - pt.z) * 0.85) * Math.min(1, (pt.z - 0.12) * 3.0);
        const alpha =
          (mode === "nebula" ? 0.44 : 0.25) *
          twinkle *
          depthFade *
          (0.65 + specVal * 0.70 + tel.treble * 0.30);

        if (alpha < 0.025) continue;

        const diam = rad * 4.4;
        ctx.globalAlpha = Math.min(0.92, alpha);
        ctx.drawImage(sprites[pt.tint], sx - diam * 0.5, sy - diam * 0.5, diam, diam);
      }

      ctx.globalAlpha = 1.0;
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [telemetryRef]);

  return <canvas ref={canvasRef} className="nebula-particles-canvas" />;
}

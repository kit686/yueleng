import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import type { AudioTelemetry, Track } from "../types/lume";

interface ArtworkFrameProps {
  track: Track | null;
  coverUrl: string | null;
  telemetryRef: React.MutableRefObject<AudioTelemetry>;
  bassPulse: number;
  onOpenStudio?: () => void;
}

/**
 * Sculptural Prism Artwork Pedestal for 乐棱
 * - Outer orbital acoustic halo canvas: 64-band polar silk wave, fine horological degree ticks & bass light pulses
 * - Center beveled crystal frame with subtle 3D mouse-tracking tilt & specular sheen
 * - Coverless tracks render a unique acoustic-fingerprint crystalline prism artwork derived from track ID & audio features
 */
export function ArtworkFrame({
  track,
  coverUrl,
  telemetryRef,
  bassPulse,
  onOpenStudio,
}: ArtworkFrameProps) {
  const orbitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prismArtRef = useRef<HTMLCanvasElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50 });

  // Outer Orbital Acoustic Halo Ring
  useEffect(() => {
    const canvas = orbitCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const start = performance.now();

    const drawOrbit = (now: number) => {
      raf = requestAnimationFrame(drawOrbit);
      const t = (now - start) * 0.001;
      const tel = telemetryRef.current;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.round(canvas.clientWidth * dpr) || 520;
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }

      const cx = size / 2;
      const cy = size / 2;
      ctx.clearRect(0, 0, size, size);

      const [sR, sG, sB] = tel.active_colors.secondary.map((v) => Math.round(v * 255));
      const [aR, aG, aB] = tel.active_colors.accent.map((v) => Math.round(v * 255));

      const baseR = size * 0.375;

      // 1. Subtle architectural precision ticks around outer compass
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.04);
      const tickCount = 72;
      for (let i = 0; i < tickCount; i++) {
        const ang = (i / tickCount) * Math.PI * 2;
        const bin = tel.spectrum[Math.floor((i / tickCount) * 63)] ?? 0;
        const isMajor = i % 6 === 0;
        const r0 = baseR + size * 0.048;
        const len = (isMajor ? size * 0.016 : size * 0.007) + bin * size * 0.032;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
        ctx.lineTo(Math.cos(ang) * (r0 + len), Math.sin(ang) * (r0 + len));
        ctx.strokeStyle = isMajor
          ? `rgba(${aR}, ${aG}, ${aB}, ${0.26 + bin * 0.55})`
          : `rgba(255, 255, 255, ${0.1 + bin * 0.34})`;
        ctx.lineWidth = (isMajor ? 1.3 : 0.85) * dpr;
        ctx.stroke();
      }
      ctx.restore();

      // 2. Primary Luminous Silk Polar Spectrum Ring
      const drawSilkRing = (
        radiusOffset: number,
        ampScale: number,
        phaseShift: number,
        strokeStyle: string,
        lineW: number,
        glowBlur: number,
      ) => {
        const pts = 128;
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const u = i / pts;
          const ang = u * Math.PI * 2 - Math.PI / 2;
          const fold = 1 - Math.abs(((u * 2 + phaseShift) % 2) - 1);
          const idx = Math.min(63, Math.floor(fold * 63));
          const spec = tel.spectrum[idx] ?? 0;
          const breath = tel.is_playing
            ? Math.sin(ang * 5 + t * 2.1 + phaseShift * 6) * (2.0 + tel.mid * 5.0)
            : Math.sin(ang * 3 + t * 0.9 + phaseShift * 4) * 3.0;
          const r =
            baseR +
            radiusOffset +
            (spec * size * 0.068 * ampScale + breath) * (0.85 + tel.bass * 0.45);
          const x = cx + Math.cos(ang) * r;
          const y = cy + Math.sin(ang) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineW * dpr;
        if (glowBlur > 0) {
          ctx.shadowColor = strokeStyle;
          ctx.shadowBlur = glowBlur * dpr;
        }
        ctx.stroke();
        ctx.restore();
      };

      drawSilkRing(
        size * 0.014,
        0.72,
        -t * 0.06 + 0.35,
        `rgba(${sR}, ${sG}, ${sB}, ${0.42 + tel.chorus_bloom * 0.32})`,
        1.5,
        12,
      );

      drawSilkRing(
        size * 0.022,
        1.0,
        t * 0.04,
        `rgba(${Math.min(255, aR + 28)}, ${Math.min(255, aG + 24)}, ${Math.min(255, aB + 22)}, ${0.65 + tel.energy * 0.32})`,
        1.75,
        14,
      );

      // Delicate orbital prism light beads
      for (let k = 0; k < 2; k++) {
        const ang = t * (k === 0 ? 0.45 : -0.32) + k * Math.PI;
        const r = baseR + size * 0.022 + tel.bass * size * 0.024;
        const bx = cx + Math.cos(ang) * r;
        const by = cy + Math.sin(ang) * r;
        const grad = ctx.createRadialGradient(bx, by, 0, bx, by, 14 * dpr);
        grad.addColorStop(0, `rgba(255, 252, 245, ${0.85 + tel.treble * 0.15})`);
        grad.addColorStop(0.35, `rgba(${aR}, ${aG}, ${aB}, 0.55)`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(bx, by, 14 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    raf = requestAnimationFrame(drawOrbit);
    return () => cancelAnimationFrame(raf);
  }, [telemetryRef]);

  // Unique Acoustic-Fingerprint Crystalline Prism Art when track has no album cover
  useEffect(() => {
    if (coverUrl) return;
    const canvas = prismArtRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const hash = track
      ? Array.from(track.id + track.title).reduce((acc, ch, i) => (acc * 31 + ch.charCodeAt(0) * (i + 3)) % 100003, 73)
      : 73;
    const acoustic = track?.acoustic;
    // Derive unique per-track sculptural geometry from acoustic signature
    const sides = acoustic
      ? Math.min(8, Math.max(5, Math.round(5 + acoustic.energy * 2.4 + acoustic.percussiveness * 1.2)))
      : 6;
    const rayAngle = ((hash % 360) / 360) * Math.PI - Math.PI / 2;
    const eccentricity = 0.78 + ((hash % 23) / 100);
    const monogram = (track?.title.trim()[0] ?? "棱").toUpperCase();
    const bpmText = acoustic ? `${Math.round(acoustic.estimated_bpm)} BPM` : "PRISM EDITION";

    let raf = 0;
    const start = performance.now();

    const drawPrismArt = (now: number) => {
      raf = requestAnimationFrame(drawPrismArt);
      const t = (now - start) * 0.00075 + (hash % 500) * 0.05;
      const tel = telemetryRef.current;
      const w = (canvas.width = 560);
      const h = (canvas.height = 560);
      const cx = w / 2;
      const cy = h / 2;

      const [pR, pG, pB] = tel.active_colors.primary.map((v) => Math.round(v * 255));
      const [sR, sG, sB] = tel.active_colors.secondary.map((v) => Math.round(v * 255));
      const [aR, aG, aB] = tel.active_colors.accent.map((v) => Math.round(v * 255));

      // Deep velvet gallery backdrop inside frame
      const bgGrad = ctx.createLinearGradient(0, 0, w, h);
      bgGrad.addColorStop(0, `rgb(${Math.round(pR * 0.78)}, ${Math.round(pG * 0.78)}, ${Math.round(pB * 0.84)})`);
      bgGrad.addColorStop(1, `rgb(${Math.round(pR * 0.30)}, ${Math.round(pG * 0.30)}, ${Math.round(pB * 0.38)})`);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Volumetric refracted color blooms tailored by track hash
      ctx.globalCompositeOperation = "screen";
      const pools = [
        {
          x: cx + Math.cos(t * 0.8 + rayAngle) * 100,
          y: cy + Math.sin(t * 0.6 + rayAngle) * 90,
          r: 300 + tel.bass * 75,
          c: `rgba(${sR}, ${sG}, ${sB}, ${0.74 + tel.chorus_bloom * 0.22})`,
        },
        {
          x: cx - Math.cos(t * 0.65 - rayAngle) * 110,
          y: cy + Math.sin(t * 0.85 + 0.8) * 100,
          r: 255 + tel.mid * 65,
          c: `rgba(${aR}, ${aG}, ${aB}, ${0.48 + tel.chorus_bloom * 0.24})`,
        },
      ];
      for (const p of pools) {
        const g = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, p.r);
        g.addColorStop(0, p.c);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }

      // Sculptural Faceted Glass Prism Polygon (unique sides & angle per track)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rayAngle * 0.35 + Math.sin(t * 0.42) * 0.2);
      const R = 144 + tel.bass * 28;
      const verts: [number, number][] = [];
      for (let i = 0; i < sides; i++) {
        const ang = (i / sides) * Math.PI * 2 - Math.PI / 2;
        const bin = tel.spectrum[Math.min(63, i * Math.floor(60 / sides))] ?? 0;
        const rad = R * (i % 2 === 0 ? 1.07 : eccentricity) + bin * 30;
        verts.push([Math.cos(ang) * rad, Math.sin(ang) * rad]);
      }

      for (let i = 0; i < sides; i++) {
        const v0 = verts[i];
        const v1 = verts[(i + 1) % sides];
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(v0[0], v0[1]);
        ctx.lineTo(v1[0], v1[1]);
        ctx.closePath();
        const facetG = ctx.createLinearGradient(0, 0, (v0[0] + v1[0]) * 0.5, (v0[1] + v1[1]) * 0.5);
        if (i % 2 === 0) {
          facetG.addColorStop(0, `rgba(${aR}, ${aG}, ${aB}, ${0.28 + tel.chorus_bloom * 0.24})`);
          facetG.addColorStop(1, `rgba(${sR}, ${sG}, ${sB}, 0.06)`);
        } else {
          facetG.addColorStop(0, `rgba(255, 255, 255, ${0.15 + tel.treble * 0.16})`);
          facetG.addColorStop(1, `rgba(${pR}, ${pG}, ${pB}, 0.14)`);
        }
        ctx.fillStyle = facetG;
        ctx.fill();
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.18 + tel.energy * 0.16})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // Inner counter-rotated crystalline core
      ctx.save();
      ctx.rotate(-t * 0.25);
      ctx.beginPath();
      const innerR = 54 + tel.mid * 18;
      for (let i = 0; i < sides; i++) {
        const ang = (i / sides) * Math.PI * 2;
        const px = Math.cos(ang) * innerR;
        const py = Math.sin(ang) * innerR;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(255, 252, 245, ${0.32 + tel.treble * 0.3})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();

      // Optical dispersion ray slicing at track-specific prism angle
      ctx.rotate(rayAngle * 0.25);
      const rayG = ctx.createLinearGradient(-w * 0.48, 0, w * 0.48, 0);
      rayG.addColorStop(0, "rgba(255,255,255,0)");
      rayG.addColorStop(0.32, `rgba(${sR}, ${sG}, ${sB}, 0.5)`);
      rayG.addColorStop(0.5, `rgba(255, 252, 245, ${0.78 + tel.bass * 0.22})`);
      rayG.addColorStop(0.68, `rgba(${aR}, ${aG}, ${aB}, 0.55)`);
      rayG.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = rayG;
      ctx.fillRect(-w * 0.48, -1.6, w * 0.96, 3.2);
      ctx.restore();

      // Subtle museum vinyl edition typography watermark
      ctx.globalCompositeOperation = "source-over";
      for (let rIdx = 0; rIdx < 3; rIdx++) {
        const rad = 180 + rIdx * 36 + tel.bass * 18;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${aR}, ${aG}, ${aB}, ${0.14 - rIdx * 0.035})`;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      ctx.fillStyle = `rgba(244, 240, 232, 0.14)`;
      ctx.font = `300 76px "Cormorant Garamond", "Songti SC", Georgia, serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(monogram, cx, cy + 2);

      ctx.fillStyle = `rgba(244, 240, 232, 0.38)`;
      ctx.font = `400 13px "JetBrains Mono", monospace`;
      ctx.textAlign = "left";
      ctx.fillText(`NO.${String(hash % 999).padStart(3, "0")}`, 34, 42);
      ctx.textAlign = "right";
      ctx.fillText(bpmText, w - 34, 42);
    };

    raf = requestAnimationFrame(drawPrismArt);
    return () => cancelAnimationFrame(raf);
  }, [coverUrl, track, telemetryRef]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    setTilt({
      rx: (0.5 - ny) * 10,
      ry: (nx - 0.5) * 10,
      gx: nx * 100,
      gy: ny * 100,
    });
  };

  const resetTilt = () => setTilt({ rx: 0, ry: 0, gx: 50, gy: 50 });

  return (
    <div className="artwork-stage-wrap">
      {/* Live Orbital 64-Band Acoustic Ring */}
      <canvas ref={orbitCanvasRef} className="artwork-orbit-canvas" />

      {/* Center Beveled Crystal Artwork Pedestal */}
      <div
        className="artwork-pedestal"
        onMouseMove={handleMouseMove}
        onMouseLeave={resetTilt}
        style={{
          transform: `perspective(900px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) scale(${(1 + bassPulse * 0.035).toFixed(4)})`,
        }}
      >
        <div
          className="artwork-aura"
          style={{
            transform: `scale(${(1 + bassPulse * 0.22).toFixed(3)})`,
          }}
        />
        <div className="artwork-frame">
          {coverUrl ? (
            <img src={coverUrl} alt={track?.title ?? "Artwork"} draggable={false} />
          ) : (
            <canvas ref={prismArtRef} />
          )}
          <div
            className="artwork-prism-sheen"
            style={{
              background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 34%, transparent 62%)`,
            }}
          />
          <div className="artwork-passepartout" />

          {track && onOpenStudio && (
            <button
              className="artwork-curate-pill"
              onClick={(e) => {
                e.stopPropagation();
                onOpenStudio();
              }}
              title="联网匹配高清封面与同步歌词，或上传本地封面"
            >
              <Sparkles size={12} />
              <span>{coverUrl ? "换封面 / 词" : "匹配封面 / 词"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

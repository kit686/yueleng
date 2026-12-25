import { useCallback, useEffect, useRef, useState } from "react";
import { INITIAL_COLORS } from "../lib/palettes";
import { api, DEFAULT_HALO_CONFIG } from "../lib/tauri-bridge";
import { EDGE_HALO_FRAG, EDGE_HALO_VERT } from "../shaders/edgeHalo";
import type { AudioTelemetry, HaloConfig, TrackToastEvent } from "../types/lume";
import { LiquidTrackToast } from "./LiquidTrackToast";

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.error("EdgeHalo shader error:", gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

/**
 * Independent Transparent Click-Through Edge Halo Window (`halo.html`).
 * Renders the dual-layer WebGL2 shader (outer breathing aura + inner silk spectrum curve)
 * plus an optional 3-second museum placard corner toast on track transitions.
 */
export function HaloOverlayApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef<HaloConfig>(DEFAULT_HALO_CONFIG);
  const targetOpacityRef = useRef<number>(1.0);
  const currentOpacityRef = useRef<number>(0.0);

  const telemetryRef = useRef<AudioTelemetry>({
    spectrum: new Array(64).fill(0),
    bass: 0.12,
    mid: 0.1,
    treble: 0.08,
    energy: 0.15,
    brightness: 0.45,
    chorus_bloom: 0.18,
    active_colors: INITIAL_COLORS,
    mood_id: "nocturne",
    mood_label_en: "NOCTURNE",
    mood_label_zh: "夜曲",
    fps_target: 60,
    is_playing: false,
    position_ms: 0,
    duration_ms: 0,
  });

  const [toast, setToast] = useState<TrackToastEvent | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [toastKey, setToastKey] = useState(0);
  const toastTimerRef = useRef<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastVisible(false);
    api.setHaloToastHitRect(null).catch(() => {});
  }, []);

  // Publish exact close-button hit-rect to Rust so ONLY the top-right × button accepts clicks
  // while keeping the rest of the desktop overlay 100% click-through.
  useEffect(() => {
    if (!toastVisible || !toast) {
      api.setHaloToastHitRect(null).catch(() => {});
      return;
    }

    const syncHitRect = () => {
      const btn = closeBtnRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      const pad = 8;
      api
        .setHaloToastHitRect({
          left: r.left - pad,
          top: r.top - pad,
          right: r.right + pad,
          bottom: r.bottom + pad,
        })
        .catch(() => {});
    };

    const rafId = requestAnimationFrame(syncHitRect);
    const settleTimer = window.setTimeout(syncHitRect, 260);
    window.addEventListener("resize", syncHitRect);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.removeEventListener("resize", syncHitRect);
      api.setHaloToastHitRect(null).catch(() => {});
    };
  }, [toastVisible, toastKey, toast]);

  useEffect(() => {
    let disposed = false;
    const unsubs: (() => void)[] = [];

    const register = async (p: Promise<() => void>) => {
      const fn = await p;
      if (disposed) fn();
      else unsubs.push(fn);
    };

    (async () => {
      const lib = await api.getLibrary();
      if (disposed) return;
      configRef.current = lib.halo_config;

      await register(
        api.onTelemetry((tel) => {
          telemetryRef.current = tel;
        }),
      );
      await register(
        api.onHaloConfig((cfg) => {
          configRef.current = cfg;
        }),
      );
      await register(
        api.onHaloVisibility((vis) => {
          targetOpacityRef.current = vis ? 1.0 : 0.0;
        }),
      );
      await register(
        api.onTrackToast((ev) => {
          if (!configRef.current.show_track_toast) return;
          setToast(ev);
          setToastKey((k) => k + 1);
          setToastVisible(true);
          if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = window.setTimeout(() => {
            setToastVisible(false);
          }, 3500);
        }),
      );
    })();

    return () => {
      disposed = true;
      unsubs.forEach((fn) => fn());
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl) return;

    const vs = compileShader(gl, gl.VERTEX_SHADER, EDGE_HALO_VERT);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, EDGE_HALO_FRAG);
    if (!vs || !fs) return;

    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, "u_res");
    const uTime = gl.getUniformLocation(program, "u_time");
    const uPrimary = gl.getUniformLocation(program, "u_primary");
    const uSecondary = gl.getUniformLocation(program, "u_secondary");
    const uAccent = gl.getUniformLocation(program, "u_accent");
    const uBass = gl.getUniformLocation(program, "u_bass");
    const uMid = gl.getUniformLocation(program, "u_mid");
    const uTreble = gl.getUniformLocation(program, "u_treble");
    const uBloom = gl.getUniformLocation(program, "u_bloom");
    const uBeat = gl.getUniformLocation(program, "u_beat");
    const uIntensity = gl.getUniformLocation(program, "u_intensity");
    const uOpacity = gl.getUniformLocation(program, "u_opacity");
    const uStyle = gl.getUniformLocation(program, "u_style");
    const uSpectrum = gl.getUniformLocation(program, "u_spectrum");

    const specArray = new Float32Array(64);
    const start = performance.now();
    let lastDraw = 0;
    let lastNow = start;
    let subAvg = 0.14;
    let subPrev = 0;
    let subCeil = 0.35;
    let beatImpulse = 0;
    let raf = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(window.innerWidth * dpr));
      const h = Math.max(1, Math.floor(window.innerHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    resize();
    window.addEventListener("resize", resize);

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      const tel = telemetryRef.current;
      const minInterval = tel.fps_target <= 30 ? 32 : 15;
      if (now - lastDraw < minInterval) return;
      const dt = Math.min(0.05, Math.max(0.004, (now - lastNow) * 0.001));
      lastNow = now;
      lastDraw = now;

      const t = (now - start) * 0.001;

      // Fill spectrum buffer (or gentle serene breathing ripple if paused/previewed)
      for (let i = 0; i < 64; i++) {
        const raw = tel.spectrum[i] ?? 0;
        const idleBreath = tel.is_playing
          ? 0
          : 0.05 + 0.035 * Math.sin(t * 1.4 + i * 0.28);
        specArray[i] = Math.max(raw, idleBreath);
      }

      // Adaptive sub-bass spectral-flux kick detector (punches cleanly on every kick & 808!)
      let subSum = 0;
      let subMax = 0;
      for (let i = 0; i < 7; i++) {
        const v = specArray[i];
        subSum += v;
        if (v > subMax) subMax = v;
      }
      const subRaw = (subSum / 7) * 0.55 + subMax * 0.45;
      subCeil = Math.max(0.22, Math.max(subRaw, subCeil - dt * 0.08));
      const subNorm = Math.min(1.0, subRaw / Math.max(subCeil * 0.92, 0.18));
      subAvg += (subNorm - subAvg) * Math.min(1, dt * 2.2);
      const subDelta = Math.max(0, subNorm - subAvg - 0.012);
      const subFlux = Math.max(0, subNorm - subPrev);
      subPrev = subNorm;

      if (tel.is_playing) {
        const rustKick = typeof tel.beat_kick === "number" ? Math.min(1.0, Math.max(0, tel.beat_kick)) : 0;
        const rustSnare = typeof tel.snare_snap === "number" ? Math.min(1.0, Math.max(0, tel.snare_snap)) : 0;
        const localTrigger = subDelta * 3.2 + subFlux * 4.0;
        const trigger = Math.max(rustKick * 1.12 + rustSnare * 0.20, localTrigger * 0.95);
        if (trigger > 0.08) {
          beatImpulse = Math.min(1.0, Math.max(beatImpulse, trigger));
        }
      }
      beatImpulse = Math.max(0, beatImpulse - dt * 4.0);

      // Graceful mist-like opacity fade-in / fade-out
      const targetOp = targetOpacityRef.current;
      currentOpacityRef.current += (targetOp - currentOpacityRef.current) * 0.08;

      const dynBass = tel.is_playing ? Math.min(1.0, Math.max(tel.bass * 1.25, subNorm * 0.92)) : tel.bass;

      const styleVal =
        configRef.current.style === "prism"
          ? 1.0
          : configRef.current.style === "razor"
            ? 2.0
            : 0.0;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, t);
      gl.uniform3fv(uPrimary, tel.active_colors.primary);
      gl.uniform3fv(uSecondary, tel.active_colors.secondary);
      gl.uniform3fv(uAccent, tel.active_colors.accent);
      gl.uniform1f(uBass, dynBass);
      gl.uniform1f(uMid, tel.mid);
      gl.uniform1f(uTreble, tel.treble);
      gl.uniform1f(uBloom, tel.chorus_bloom);
      gl.uniform1f(uBeat, beatImpulse);
      gl.uniform1f(uIntensity, Math.min(1.0, Math.max(0.05, configRef.current.intensity)));
      gl.uniform1f(uOpacity, currentOpacityRef.current);
      gl.uniform1f(uStyle, styleVal);
      gl.uniform1fv(uSpectrum, specArray);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(buf);
    };
  }, [EDGE_HALO_FRAG]);

  return (
    <>
      <canvas ref={canvasRef} className="halo-canvas" />
      <LiquidTrackToast
        toast={toast}
        visible={toastVisible}
        toastKey={toastKey}
        placement="corner"
        onDismiss={dismissToast}
        closeBtnRef={closeBtnRef}
      />
    </>
  );
}

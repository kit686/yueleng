import { useEffect, useRef } from "react";
import { FLUID_STAGE_FRAG, FLUID_STAGE_VERT } from "../shaders/fluidStage";
import type { AudioTelemetry } from "../types/lume";

interface FluidBackdropProps {
  telemetryRef: React.MutableRefObject<AudioTelemetry>;
  seed: number;
  className?: string;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("Fluid shader error:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function FluidBackdrop({
  telemetryRef,
  seed,
  className = "fluid-backdrop-canvas",
}: FluidBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const seedRef = useRef(seed);
  seedRef.current = seed;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl) return;

    const vs = compileShader(gl, gl.VERTEX_SHADER, FLUID_STAGE_VERT);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FLUID_STAGE_FRAG);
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
    const uSeed = gl.getUniformLocation(program, "u_seed");
    const uSpectrum = gl.getUniformLocation(program, "u_spectrum");

    const specArr = new Float32Array(64);
    let raf = 0;
    let lastDraw = 0;
    const start = performance.now();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      const tel = telemetryRef.current;
      const minInterval = tel.fps_target <= 30 ? 32 : 15;
      if (now - lastDraw < minInterval) return;
      lastDraw = now;

      const t = (now - start) * 0.001;
      for (let i = 0; i < 64; i++) {
        const v = tel.spectrum[i] ?? 0;
        // Subtle calm gallery wave breathing when paused so horizon stays alive & poetic
        const idle = tel.is_playing ? 0 : 0.045 + 0.03 * Math.sin(t * 1.1 + i * 0.22);
        specArr[i] = Math.max(v, idle);
      }

      gl.useProgram(program);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, t);
      gl.uniform3fv(uPrimary, tel.active_colors.primary);
      gl.uniform3fv(uSecondary, tel.active_colors.secondary);
      gl.uniform3fv(uAccent, tel.active_colors.accent);
      gl.uniform1f(uBass, tel.bass);
      gl.uniform1f(uMid, tel.mid);
      gl.uniform1f(uTreble, tel.treble);
      gl.uniform1f(uBloom, tel.chorus_bloom);
      gl.uniform1f(uSeed, seedRef.current);
      gl.uniform1fv(uSpectrum, specArr);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(buf);
    };
  }, [telemetryRef]);

  return <canvas ref={canvasRef} className={className} />;
}

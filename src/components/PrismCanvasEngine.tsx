import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import {
  ACOUSTIC_NEBULA_FRAG,
  KINETIC_MONOLITH_FRAG,
  LIQUID_VINYL_FRAG,
  POST_BLOOM_EXTRACT_FRAG,
  POST_BLUR_FRAG,
  POST_COMPOSITE_FRAG,
  PRISM_SINGULARITY_FRAG,
  PRISM_SPACE_VERT,
  type VisualSpaceId,
} from "../shaders/prismSpaces";
import type { AudioTelemetry } from "../types/lume";

// Bump whenever GL pipeline changes so HMR cleanly recovers from any lost/stale WebGL2 canvas
const ENGINE_REV = 17;

export interface PrismCanvasHandle {
  triggerRipple: (clientX: number, clientY: number) => void;
  triggerTransition: () => void;
}

interface PrismCanvasEngineProps {
  telemetryRef: React.MutableRefObject<AudioTelemetry>;
  space: VisualSpaceId;
  coverUrl: string | null;
  seed: number;
  zenMode: boolean;
  isEmpty?: boolean;
}

interface CompiledSpaceProgram {
  program: WebGLProgram;
  posLoc: number;
  locs: {
    res: WebGLUniformLocation | null;
    time: WebGLUniformLocation | null;
    primary: WebGLUniformLocation | null;
    secondary: WebGLUniformLocation | null;
    accent: WebGLUniformLocation | null;
    bass: WebGLUniformLocation | null;
    mid: WebGLUniformLocation | null;
    treble: WebGLUniformLocation | null;
    bloom: WebGLUniformLocation | null;
    beat: WebGLUniformLocation | null;
    rhythm: WebGLUniformLocation | null;
    director: WebGLUniformLocation | null;
    playState: WebGLUniformLocation | null;
    seed: WebGLUniformLocation | null;
    mouse: WebGLUniformLocation | null;
    centerMix: WebGLUniformLocation | null;
    transition: WebGLUniformLocation | null;
    hdrMode: WebGLUniformLocation | null;
    spectrum: WebGLUniformLocation | null;
    ripples: WebGLUniformLocation | null;
    coverTex: WebGLUniformLocation | null;
    prevCoverTex: WebGLUniformLocation | null;
    coverMix: WebGLUniformLocation | null;
    historyTex: WebGLUniformLocation | null;
    hasCover: WebGLUniformLocation | null;
  };
}

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error("Prism WebGL2 shader compile error:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkRawProgram(
  gl: WebGL2RenderingContext,
  vs: WebGLShader,
  fragSrc: string,
): WebGLProgram | null {
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("Prism WebGL2 program link error:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function buildSpaceProgram(
  gl: WebGL2RenderingContext,
  vs: WebGLShader,
  fragSrc: string,
): CompiledSpaceProgram | null {
  const program = linkRawProgram(gl, vs, fragSrc);
  if (!program) return null;
  return {
    program,
    posLoc: gl.getAttribLocation(program, "a_pos"),
    locs: {
      res: gl.getUniformLocation(program, "u_res"),
      time: gl.getUniformLocation(program, "u_time"),
      primary: gl.getUniformLocation(program, "u_primary"),
      secondary: gl.getUniformLocation(program, "u_secondary"),
      accent: gl.getUniformLocation(program, "u_accent"),
      bass: gl.getUniformLocation(program, "u_bass"),
      mid: gl.getUniformLocation(program, "u_mid"),
      treble: gl.getUniformLocation(program, "u_treble"),
      bloom: gl.getUniformLocation(program, "u_bloom"),
      beat: gl.getUniformLocation(program, "u_beat"),
      rhythm: gl.getUniformLocation(program, "u_rhythm"),
      director: gl.getUniformLocation(program, "u_director"),
      playState: gl.getUniformLocation(program, "u_playState"),
      seed: gl.getUniformLocation(program, "u_seed"),
      mouse: gl.getUniformLocation(program, "u_mouse"),
      centerMix: gl.getUniformLocation(program, "u_centerMix"),
      transition: gl.getUniformLocation(program, "u_transition"),
      hdrMode: gl.getUniformLocation(program, "u_hdrMode"),
      spectrum: gl.getUniformLocation(program, "u_spectrum"),
      ripples: gl.getUniformLocation(program, "u_ripples"),
      coverTex: gl.getUniformLocation(program, "u_coverTex"),
      prevCoverTex: gl.getUniformLocation(program, "u_prevCoverTex"),
      coverMix: gl.getUniformLocation(program, "u_coverMix"),
      historyTex: gl.getUniformLocation(program, "u_historyTex"),
      hasCover: gl.getUniformLocation(program, "u_hasCover"),
    },
  };
}

function createRgba8Fbo(gl: WebGL2RenderingContext, w: number, h: number): FboTarget | null {
  const fbo = gl.createFramebuffer();
  const tex = gl.createTexture();
  if (!fbo || !tex) return null;

  const safeW = Math.max(2, w);
  const safeH = Math.max(2, h);
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, safeW, safeH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);

  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return null;
  }
  return { fbo, tex, w: safeW, h: safeH };
}

function destroyFbo(gl: WebGL2RenderingContext, target: FboTarget | null) {
  if (!target) return;
  gl.deleteFramebuffer(target.fbo);
  gl.deleteTexture(target.tex);
}

/**
 * 乐棱 3.1 — Rock-Solid High-FPS WebGL2 Optical Art Engine
 * - Dedicated VAO + complete GL state hygiene + automatic WebGL context-lost recovery
 * - Full-resolution album cover texture with hardware mipmaps on TEXTURE0
 * - Fast 4-pass RGBA8 selective bloom + 64x64 R8 GPU audio spectrum waterfall history texture
 */
export const PrismCanvasEngine = forwardRef<PrismCanvasHandle, PrismCanvasEngineProps>(
  function PrismCanvasEngine({ telemetryRef, space, coverUrl, seed, zenMode, isEmpty = false }, ref) {
    const [glRevision, setGlRevision] = useState(0);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const spaceRef = useRef<VisualSpaceId>(space);
    const seedRef = useRef(seed);
    const zenRef = useRef(zenMode);
    const emptyRef = useRef(isEmpty);

    const mouseTargetRef = useRef({ x: 0.5, y: 0.5 });
    const mouseSmoothRef = useRef({ x: 0.5, y: 0.5 });
    const ripplesRef = useRef<{ x: number; y: number; birth: number; active: number }[]>([
      { x: 0.5, y: 0.5, birth: -10, active: 0 },
      { x: 0.5, y: 0.5, birth: -10, active: 0 },
      { x: 0.5, y: 0.5, birth: -10, active: 0 },
      { x: 0.5, y: 0.5, birth: -10, active: 0 },
    ]);
    const rippleCursorRef = useRef(0);
    const transitionRef = useRef(0);
    const startTimeRef = useRef(performance.now());

    const glRef = useRef<WebGL2RenderingContext | null>(null);
    const coverTexRef = useRef<WebGLTexture | null>(null);
    const prevCoverTexRef = useRef<WebGLTexture | null>(null);
    const coverMixRef = useRef(1.0);
    const coverLoadSeqRef = useRef(0);
    const hasCoverTargetRef = useRef(0);
    const coverUrlRef = useRef<string | null>(coverUrl);

    spaceRef.current = space;
    seedRef.current = seed;
    zenRef.current = zenMode;
    emptyRef.current = isEmpty;
    coverUrlRef.current = coverUrl;

    useImperativeHandle(ref, () => ({
      triggerRipple(clientX: number, clientY: number) {
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        const idx = rippleCursorRef.current % 4;
        rippleCursorRef.current += 1;
        ripplesRef.current[idx] = {
          x: clientX / w,
          y: 1.0 - clientY / h,
          birth: (performance.now() - startTimeRef.current) * 0.001,
          active: 1,
        };
      },
      triggerTransition() {
        transitionRef.current = 1.0;
      },
    }));

    useEffect(() => {
      transitionRef.current = 0.88;
    }, [space, seed]);

    // Upload current track's full-resolution album cover with dual-texture GPU liquid crossfade!
    const uploadCoverToGl = useRef<((url: string | null) => void) | null>(null);
    uploadCoverToGl.current = (url: string | null) => {
      const gl = glRef.current;
      const activeTex = coverTexRef.current;
      const spareTex = prevCoverTexRef.current;
      const loadSeq = ++coverLoadSeqRef.current;
      if (!url || !gl || !activeTex || !spareTex || gl.isContextLost()) {
        hasCoverTargetRef.current = 0;
        coverMixRef.current = 1.0;
        return;
      }
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (
          loadSeq !== coverLoadSeqRef.current ||
          glRef.current !== gl ||
          !coverTexRef.current ||
          !prevCoverTexRef.current ||
          gl.isContextLost()
        ) {
          return;
        }
        const hadExistingCover = hasCoverTargetRef.current > 0.5;
        // Upload into spare texture slot first so the old cover remains intact for zero-copy crossfade
        const targetTex = hadExistingCover ? prevCoverTexRef.current : coverTexRef.current;
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, targetTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

        if (hadExistingCover) {
          // Ping-pong swap: new cover becomes active (TEXTURE0), previous cover stays on TEXTURE4
          const oldActive = coverTexRef.current;
          coverTexRef.current = targetTex;
          prevCoverTexRef.current = oldActive;
          coverMixRef.current = 0.0;
        } else {
          coverMixRef.current = 1.0;
        }
        hasCoverTargetRef.current = 1;
      };
      img.onerror = () => {
        if (loadSeq === coverLoadSeqRef.current && glRef.current === gl) {
          hasCoverTargetRef.current = 0;
          coverMixRef.current = 1.0;
        }
      };
      img.src = url;
    };

    useEffect(() => {
      uploadCoverToGl.current?.(coverUrl);
    }, [coverUrl]);

    // Pure zero-DOM-allocation pointer + mobile gyroscope tracking for smooth WebGL 3D light/crystal/vinyl parallax
    useEffect(() => {
      let lastTouchAt = 0;
      let baseGamma: number | null = null;
      let baseBeta: number | null = null;

      const publishTilt = (x: number, y: number) => {
        mouseTargetRef.current.x = x;
        mouseTargetRef.current.y = y;
        (window as unknown as { __yuelengParallax?: { x: number; y: number } }).__yuelengParallax = {
          x,
          y,
        };
      };

      const onPointerMove = (e: PointerEvent) => {
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        if (e.pointerType === "touch") {
          lastTouchAt = performance.now();
        }
        publishTilt(e.clientX / w, 1.0 - e.clientY / h);
      };

      const onDeviceOrientation = (e: DeviceOrientationEvent) => {
        if (e.gamma == null || e.beta == null) return;
        // Let active finger touch gestures temporarily take priority, then smoothly hand back to gyroscope
        if (performance.now() - lastTouchAt < 1800) return;

        const g = Math.max(-65, Math.min(65, e.gamma));
        const b = Math.max(-45, Math.min(135, e.beta));

        if (baseGamma === null || baseBeta === null) {
          baseGamma = g;
          baseBeta = b;
        } else {
          // Slow posture calibration (~3.5s) adapts naturally whether held upright, angled, or lying down
          baseGamma += (g - baseGamma) * 0.014;
          baseBeta += (b - baseBeta) * 0.014;
        }

        const relG = Math.max(-24, Math.min(24, g - baseGamma));
        const relB = Math.max(-20, Math.min(20, b - baseBeta));
        const gx = Math.max(0.06, Math.min(0.94, 0.5 + relG / 26.0));
        const gy = Math.max(0.06, Math.min(0.94, 0.5 - relB / 24.0));
        publishTilt(gx, gy);
      };

      window.addEventListener("pointermove", onPointerMove, { passive: true });
      window.addEventListener("deviceorientation", onDeviceOrientation, true);
      return () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("deviceorientation", onDeviceOrientation, true);
      };
    }, []);

    // Main WebGL2 Render Loop
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const onContextLost = (e: Event) => {
        e.preventDefault();
        glRef.current = null;
        coverTexRef.current = null;
        prevCoverTexRef.current = null;
      };
      const onContextRestored = () => {
        setGlRevision((r) => r + 1);
      };
      canvas.addEventListener("webglcontextlost", onContextLost, false);
      canvas.addEventListener("webglcontextrestored", onContextRestored, false);

      const isMobileInit =
        window.innerWidth <= 820 || /Android|iPhone|iPad/i.test(navigator.userAgent);
      // preserveDrawingBuffer on desktop prevents WebView2/D3D11 black-screen flashes during
      // Windows modal window drag (WM_ENTERSIZEMOVE) and multi-monitor DPI swaps!
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: !isMobileInit,
        powerPreference: "default",
      });
      if (!gl || gl.isContextLost()) {
        return () => {
          canvas.removeEventListener("webglcontextlost", onContextLost);
          canvas.removeEventListener("webglcontextrestored", onContextRestored);
        };
      }
      glRef.current = gl;

      // Clean initial GL pipeline state
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.colorMask(true, true, true, true);

      const vs = compileShader(gl, gl.VERTEX_SHADER, PRISM_SPACE_VERT);
      if (!vs) {
        return () => {
          canvas.removeEventListener("webglcontextlost", onContextLost);
          canvas.removeEventListener("webglcontextrestored", onContextRestored);
        };
      }

      const programs: Partial<Record<VisualSpaceId, CompiledSpaceProgram>> = {
        prism: buildSpaceProgram(gl, vs, PRISM_SINGULARITY_FRAG) ?? undefined,
        vinyl: buildSpaceProgram(gl, vs, LIQUID_VINYL_FRAG) ?? undefined,
        nebula: buildSpaceProgram(gl, vs, ACOUSTIC_NEBULA_FRAG) ?? undefined,
        monolith: buildSpaceProgram(gl, vs, KINETIC_MONOLITH_FRAG) ?? undefined,
      };

      const extractProg = linkRawProgram(gl, vs, POST_BLOOM_EXTRACT_FRAG);
      const blurProg = linkRawProgram(gl, vs, POST_BLUR_FRAG);
      const compProg = linkRawProgram(gl, vs, POST_COMPOSITE_FRAG);
      gl.deleteShader(vs);

      const extLocs = extractProg
        ? {
            pos: gl.getAttribLocation(extractProg, "a_pos"),
            sceneTex: gl.getUniformLocation(extractProg, "u_sceneTex"),
            texelSize: gl.getUniformLocation(extractProg, "u_texelSize"),
            threshold: gl.getUniformLocation(extractProg, "u_threshold"),
          }
        : null;
      const blurLocs = blurProg
        ? {
            pos: gl.getAttribLocation(blurProg, "a_pos"),
            inputTex: gl.getUniformLocation(blurProg, "u_inputTex"),
            dir: gl.getUniformLocation(blurProg, "u_dir"),
          }
        : null;
      const compLocs = compProg
        ? {
            pos: gl.getAttribLocation(compProg, "a_pos"),
            sceneTex: gl.getUniformLocation(compProg, "u_sceneTex"),
            bloomTex: gl.getUniformLocation(compProg, "u_bloomTex"),
            res: gl.getUniformLocation(compProg, "u_res"),
            time: gl.getUniformLocation(compProg, "u_time"),
            beat: gl.getUniformLocation(compProg, "u_beat"),
            bloomStrength: gl.getUniformLocation(compProg, "u_bloomStrength"),
            transition: gl.getUniformLocation(compProg, "u_transition"),
          }
        : null;

      // Dedicated VAO + Fullscreen Quad Buffer (immune to stale attribute bindings across HMR!)
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW,
      );

      // TEXTURE0 & TEXTURE4: Dual album cover textures for zero-copy GPU liquid crossfade on track change
      const createFallbackCoverTex = (unit: number) => {
        const tex = gl.createTexture();
        gl.activeTexture(unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          1,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array([22, 26, 42, 255]),
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return tex;
      };
      const coverTexA = createFallbackCoverTex(gl.TEXTURE0);
      const coverTexB = createFallbackCoverTex(gl.TEXTURE4);
      coverTexRef.current = coverTexA;
      prevCoverTexRef.current = coverTexB;
      coverMixRef.current = 1.0;
      hasCoverTargetRef.current = 0;

      // TEXTURE1: 64x64 Audio Spectrum Waterfall History Texture (R8)
      const HIST_W = 64;
      const HIST_H = 64;
      const histData = new Uint8Array(HIST_W * HIST_H);
      const historyTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, historyTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, HIST_W, HIST_H, 0, gl.RED, gl.UNSIGNED_BYTE, histData);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      let sceneFbo: FboTarget | null = null;
      let qFboA: FboTarget | null = null;
      let qFboB: FboTarget | null = null;
      let postEnabled = false;
      let fboW = 0;
      let fboH = 0;

      const rebuildFbos = (w: number, h: number) => {
        if (w === fboW && h === fboH && postEnabled) return;
        destroyFbo(gl, sceneFbo);
        destroyFbo(gl, qFboA);
        destroyFbo(gl, qFboB);
        sceneFbo = qFboA = qFboB = null;
        postEnabled = false;
        fboW = w;
        fboH = h;

        if (!extractProg || !blurProg || !compProg) return;
        const s = createRgba8Fbo(gl, w, h);
        const qa = createRgba8Fbo(gl, Math.max(4, Math.floor(w / 4)), Math.max(4, Math.floor(h / 4)));
        const qb = createRgba8Fbo(gl, Math.max(4, Math.floor(w / 4)), Math.max(4, Math.floor(h / 4)));
        if (s && qa && qb) {
          sceneFbo = s;
          qFboA = qa;
          qFboB = qb;
          postEnabled = true;
        } else {
          destroyFbo(gl, s);
          destroyFbo(gl, qa);
          destroyFbo(gl, qb);
        }
      };

      const bindQuad = (posLoc: number) => {
        if (posLoc < 0) return;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
      };

      const specArr = new Float32Array(64);
      const smoothHistSpec = new Float32Array(64);
      const rippleArr = new Float32Array(16);
      let raf = 0;
      let lastDraw = 0;
      let lastFrameNow = performance.now();
      startTimeRef.current = lastFrameNow;

      let subAvg = 0.14;
      let subPrev = 0.0;
      let midPrev = 0.0;
      let subPeakCeil = 0.35;
      let beatImpulse = 0;
      let beatSpring = 0;
      let beatSpringVel = 0;
      let snareSnap = 0;
      let subThump = 0;
      let rhythmPhase = 0;
      // Multi-timescale Emotional Section Director (Verse twilight -> Chorus cinema aperture)
      let shortEnergy = 0.16;
      let longEnergy = 0.22;
      let sectionLift = 0.12;
      let airShimmer = 0.08;
      let grooveFlow = 0;
      let warmthSmooth = 0.55;
      // Physical rotational inertia for 3D Liquid Obsidian Vinyl
      let playSmooth = 0;
      let vinylOmega = 0.10;
      let vinylAngle = 0;
      let progressSmooth = 0.16;
      let centerMixSmooth = emptyRef.current || zenRef.current ? 1.0 : 0.0;
      let hasCoverSmooth = 0;

      const isMobileViewport = () =>
        window.innerWidth <= 820 || /Android|iPhone|iPad/i.test(navigator.userAgent);

      let pendingResize = true;
      let forceNextDraw = true;

      const syncCanvasSize = () => {
        const cw = canvas.clientWidth;
        const ch = canvas.clientHeight;
        // Ignore transient 0x0 geometry during window minimize/restore or modal drag transitions
        if (cw < 2 || ch < 2) return false;
        const mobile = isMobileViewport();
        // Mobile pixel-budget cap (1.0 DPR / max 960px) stays crisp on crystal edges & vinyl grooves while cutting GPU fill-rate ~85%
        const dprCap = mobile ? 1.0 : 1.15;
        const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
        let w = Math.max(2, Math.floor(cw * dpr));
        let h = Math.max(2, Math.floor(ch * dpr));
        if (mobile) {
          const maxDim = 960;
          const longest = Math.max(w, h);
          if (longest > maxDim) {
            const scale = maxDim / longest;
            w = Math.max(2, Math.floor(w * scale));
            h = Math.max(2, Math.floor(h * scale));
          }
        }
        let changed = false;
        if (Math.abs(canvas.width - w) > 2 || Math.abs(canvas.height - h) > 2) {
          canvas.width = w;
          canvas.height = h;
          changed = true;
          if (!mobile) {
            rebuildFbos(w, h);
          } else {
            destroyFbo(gl, sceneFbo);
            destroyFbo(gl, qFboA);
            destroyFbo(gl, qFboB);
            sceneFbo = qFboA = qFboB = null;
            postEnabled = false;
            fboW = w;
            fboH = h;
          }
        } else if (!mobile && !postEnabled && extractProg && blurProg && compProg && fboW === 0) {
          rebuildFbos(w, h);
          changed = true;
        }
        pendingResize = false;
        return changed;
      };

      const renderFrame = (now: number, force = false) => {
        if (document.hidden || gl.isContextLost()) return;

        const tel = telemetryRef.current;
        const minInterval = !tel.is_playing
          ? 40
          : tel.fps_target <= 30
            ? 33
            : 18;
        if (!force && !forceNextDraw && !pendingResize && now - lastDraw < minInterval) return;

        const activeSpace = spaceRef.current;
        const compiled = programs[activeSpace] ?? programs.prism;
        if (!compiled) return;

        // Resize canvas & FBOs atomically right before drawing so the buffer is NEVER presented cleared/black!
        const didResize = syncCanvasSize();
        if (canvas.width < 2 || canvas.height < 2) return;
        forceNextDraw = false;

        const dt = Math.min(0.05, Math.max(0.004, (now - lastFrameNow) * 0.001));
        lastFrameNow = now;
        lastDraw = now;

        const t = (now - startTimeRef.current) * 0.001;

        for (let i = 0; i < 64; i++) {
          const v = tel.spectrum[i] ?? 0;
          const idle = tel.is_playing
            ? 0
            : 0.055 + 0.038 * Math.sin(t * 1.3 + i * 0.22);
          specArr[i] = Math.min(1.0, Math.max(v, idle));
        }

        // Pro Multi-Band Spectral-Flux & Elastic Spring Beat Engine (directly from raw 64-bin FFT!)
        // Solves Rust-smoothed tel.bass sluggishness so EVERY 808 kick, snare & drop punches boldly!
        let subSum = 0;
        let subMax = 0;
        for (let i = 0; i < 7; i++) {
          const v = specArr[i];
          subSum += v;
          if (v > subMax) subMax = v;
        }
        const subRaw = (subSum / 7) * 0.55 + subMax * 0.45;

        let midSum = 0;
        let midMax = 0;
        for (let i = 10; i < 32; i++) {
          const v = specArr[i];
          midSum += v;
          if (v > midMax) midMax = v;
        }
        const midRaw = (midSum / 22) * 0.62 + midMax * 0.38;

        let highSum = 0;
        for (let i = 34; i < 58; i++) highSum += specArr[i];
        const highRaw = highSum / 24;

        // Adaptive dynamic ceiling so quiet acoustic tracks & loud Phonk/EDM both hit full rhythmic range
        subPeakCeil = Math.max(0.22, Math.max(subRaw, subPeakCeil - dt * 0.08));
        const subNorm = Math.min(1.0, subRaw / Math.max(subPeakCeil * 0.92, 0.18));

        subAvg += (subNorm - subAvg) * Math.min(1, dt * 2.1);
        const subDelta = Math.max(0, subNorm - subAvg - 0.012);
        const subFlux = Math.max(0, subNorm - subPrev);
        const midFlux = Math.max(0, midRaw - midPrev);
        subPrev = subNorm;
        midPrev = midRaw;

        if (tel.is_playing) {
          // Prioritize exact Rust PCM-tap beat_kick & snare_snap (eliminates Android WebView IPC beat drift!)
          const rustKick = typeof tel.beat_kick === "number" ? Math.min(1.0, Math.max(0, tel.beat_kick)) : 0;
          const rustSnare = typeof tel.snare_snap === "number" ? Math.min(1.0, Math.max(0, tel.snare_snap)) : 0;
          const localKick = subDelta * 3.0 + subFlux * 3.6;
          const kickPower = Math.min(1.0, Math.max(rustKick * 1.12, localKick * 0.96));
          if (kickPower > 0.10) {
            if (kickPower > beatImpulse * 0.74) {
              beatSpringVel += (kickPower - beatSpring) * 12.2;
            }
            beatImpulse = Math.min(1.0, Math.max(beatImpulse, kickPower));
          }
          const localSnare = midFlux * 4.4 + Math.max(0, highRaw - tel.treble) * 2.4;
          const snarePower = Math.min(1.0, Math.max(rustSnare * 1.10, localSnare * 0.94));
          if (snarePower > 0.10) {
            snareSnap = Math.min(1.0, Math.max(snareSnap, snarePower));
          }
          // Fast attack, weighted luxury release for sustained 808 thump
          const thumpTarget = Math.min(1.0, Math.pow(subNorm, 1.2) * 0.78 + tel.bass * 0.34);
          subThump += (thumpTarget - subThump) * Math.min(1, dt * (thumpTarget > subThump ? 19.0 : 7.2));
        } else {
          subThump *= Math.max(0, 1 - dt * 5.0);
        }

        beatImpulse = Math.max(0, beatImpulse - dt * 4.1);
        snareSnap = Math.max(0, snareSnap - dt * 5.2);

        // Weighted precision spring oscillator: crisp outward kick impulse with poised recovery (no frantic jitter!)
        const springAcc = (beatImpulse - beatSpring) * 145.0 - beatSpringVel * 19.0;
        beatSpringVel += springAcc * dt;
        beatSpring = Math.max(-0.08, Math.min(1.02, beatSpring + beatSpringVel * dt));
        const elasticKick = Math.max(0, beatSpring);

        // Audio-accelerated kinetic rhythm phase (glides smoothly forward on every beat)
        rhythmPhase += dt * (tel.is_playing ? 0.36 + subThump * 1.05 + elasticKick * 2.0 : 0.14);

        // Multi-timescale Musical Mood-Arc Director (cinematic lighting transition between verses & choruses)
        const instEnergy = subRaw * 0.36 + midRaw * 0.42 + highRaw * 0.22;
        if (tel.is_playing) {
          shortEnergy += (instEnergy - shortEnergy) * Math.min(1, dt * 2.2);
          longEnergy += (instEnergy - longEnergy) * Math.min(1, dt * 0.15);
          const relLift = Math.max(0, (shortEnergy - longEnergy * 0.92) / Math.max(longEnergy, 0.12));
          const liftTarget = Math.min(1.0, Math.max(0.08, relLift * 0.72 + tel.chorus_bloom * 0.68 + shortEnergy * 0.25));
          sectionLift += (liftTarget - sectionLift) * Math.min(1, dt * (liftTarget > sectionLift ? 1.35 : 0.62));

          const airTarget = Math.min(1.0, highRaw * 1.45 + tel.treble * 0.45);
          airShimmer += (airTarget - airShimmer) * Math.min(1, dt * (airTarget > airShimmer ? 5.2 : 2.6));

          const warmTarget = Math.min(
            1.0,
            Math.max(0.15, (subRaw + midRaw * 0.62) / Math.max(subRaw + midRaw + highRaw * 1.25, 0.08)),
          );
          warmthSmooth += (warmTarget - warmthSmooth) * Math.min(1, dt * 1.8);
          grooveFlow += dt * (0.28 + sectionLift * 0.45 + subThump * 0.32);
        } else {
          sectionLift += (0.12 - sectionLift) * Math.min(1, dt * 1.2);
          airShimmer += (0.06 - airShimmer) * Math.min(1, dt * 1.8);
          grooveFlow += dt * 0.12;
        }
        coverMixRef.current = Math.min(1.0, coverMixRef.current + dt * 1.15);

        // Physical turntable rotational inertia (smooth spin-up & damped coast-to-stop) + groove progress
        const playTarget = tel.is_playing ? 1.0 : 0.0;
        playSmooth += (playTarget - playSmooth) * Math.min(1, dt * 4.2);
        const omegaTarget = tel.is_playing ? 0.58 : emptyRef.current ? 0.10 : 0.0;
        vinylOmega += (omegaTarget - vinylOmega) * Math.min(1, dt * (tel.is_playing ? 2.8 : 1.9));
        vinylAngle = (vinylAngle + vinylOmega * dt) % (Math.PI * 2);
        const rawProgress =
          tel.duration_ms > 0
            ? Math.min(1, Math.max(0, tel.position_ms / tel.duration_ms))
            : 0.18;
        progressSmooth += (rawProgress - progressSmooth) * Math.min(1, dt * 7.5);

        // Dynamically boosted reactive bands (preserves calm idle when paused)
        const dynBass = tel.is_playing ? Math.min(1.0, Math.max(tel.bass * 1.25, subThump)) : tel.bass;
        const dynMid = tel.is_playing ? Math.min(1.0, Math.max(tel.mid * 1.22, midRaw * 1.15)) : tel.mid;
        const dynTreble = tel.is_playing ? Math.min(1.0, Math.max(tel.treble * 1.25, highRaw * 1.35)) : tel.treble;

        mouseSmoothRef.current.x += (mouseTargetRef.current.x - mouseSmoothRef.current.x) * Math.min(1, dt * 6.0);
        mouseSmoothRef.current.y += (mouseTargetRef.current.y - mouseSmoothRef.current.y) * Math.min(1, dt * 6.0);
        const isPortrait = canvas.height > canvas.width && window.innerWidth <= 820;
        const centerTarget = zenRef.current || emptyRef.current || isPortrait ? 1.0 : 0.0;
        centerMixSmooth += (centerTarget - centerMixSmooth) * Math.min(1, dt * 3.6);
        hasCoverSmooth += (hasCoverTargetRef.current - hasCoverSmooth) * Math.min(1, dt * 2.8);
        transitionRef.current = Math.max(0, transitionRef.current - dt * 1.35);

        if (activeSpace === "nebula") {
          histData.copyWithin(HIST_W, 0, (HIST_H - 1) * HIST_W);
          const histAlpha = Math.min(1, dt * 11.5);
          for (let i = 0; i < 64; i++) {
            // 5-tap horizontal Gaussian soften turns jagged raw FFT bins into silky liquid wave swells
            const sM2 = specArr[Math.max(0, i - 2)];
            const sM1 = specArr[Math.max(0, i - 1)];
            const s0 = specArr[i];
            const sP1 = specArr[Math.min(63, i + 1)];
            const sP2 = specArr[Math.min(63, i + 2)];
            const spatial = sM2 * 0.10 + sM1 * 0.22 + s0 * 0.36 + sP1 * 0.22 + sP2 * 0.10;
            smoothHistSpec[i] += (spatial - smoothHistSpec[i]) * histAlpha;
            histData[i] = Math.max(0, Math.min(255, Math.round(smoothHistSpec[i] * 255)));
          }
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, historyTex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HIST_W, HIST_H, gl.RED, gl.UNSIGNED_BYTE, histData);
        }

        for (let i = 0; i < 4; i++) {
          const rp = ripplesRef.current[i];
          const age = t - rp.birth;
          rippleArr[i * 4 + 0] = rp.x;
          rippleArr[i * 4 + 1] = rp.y;
          rippleArr[i * 4 + 2] = age;
          rippleArr[i * 4 + 3] = rp.active && age < 2.2 ? 1.0 : 0.0;
        }

        // Single-pass direct ACES rendering on mobile skips 3 heavy offscreen bloom passes for silky 60fps
        const usePost =
          !isMobileViewport() &&
          postEnabled &&
          sceneFbo &&
          qFboA &&
          qFboB &&
          extLocs &&
          blurLocs &&
          compLocs;

        // PASS 1: Scene Space
        if (usePost && sceneFbo) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo.fbo);
          gl.viewport(0, 0, sceneFbo.w, sceneFbo.h);
        } else {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, canvas.width, canvas.height);
        }

        gl.useProgram(compiled.program);
        bindQuad(compiled.posLoc);
        const L = compiled.locs;
        gl.uniform2f(L.res, canvas.width, canvas.height);
        gl.uniform1f(L.time, t);
        gl.uniform3fv(L.primary, tel.active_colors.primary);
        gl.uniform3fv(L.secondary, tel.active_colors.secondary);
        gl.uniform3fv(L.accent, tel.active_colors.accent);
        gl.uniform1f(L.bass, dynBass);
        gl.uniform1f(L.mid, dynMid);
        gl.uniform1f(L.treble, dynTreble);
        gl.uniform1f(L.bloom, tel.chorus_bloom);
        gl.uniform1f(L.beat, elasticKick);
        gl.uniform4f(L.rhythm, elasticKick, snareSnap, subThump, rhythmPhase);
        gl.uniform4f(L.director, sectionLift, airShimmer, grooveFlow, warmthSmooth);
        gl.uniform4f(L.playState, playSmooth, vinylAngle, progressSmooth, Math.min(1, vinylOmega / 0.58));
        gl.uniform1f(L.seed, seedRef.current);
        gl.uniform2f(L.mouse, mouseSmoothRef.current.x, mouseSmoothRef.current.y);
        gl.uniform1f(L.centerMix, centerMixSmooth);
        gl.uniform1f(L.transition, transitionRef.current);
        gl.uniform1f(L.hdrMode, usePost ? 1.0 : 0.0);
        gl.uniform1fv(L.spectrum, specArr);
        gl.uniform4fv(L.ripples, rippleArr);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, coverTexRef.current);
        gl.uniform1i(L.coverTex, 0);

        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, prevCoverTexRef.current);
        gl.uniform1i(L.prevCoverTex, 4);
        gl.uniform1f(L.coverMix, coverMixRef.current);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, historyTex);
        gl.uniform1i(L.historyTex, 1);

        gl.uniform1f(L.hasCover, hasCoverSmooth);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        if (!usePost || !sceneFbo || !qFboA || !qFboB || !extractProg || !blurProg || !compProg || !extLocs || !blurLocs || !compLocs) {
          return;
        }

        // PASS 2: Fast Selective Bright Extract (1/4 res)
        gl.bindFramebuffer(gl.FRAMEBUFFER, qFboA.fbo);
        gl.viewport(0, 0, qFboA.w, qFboA.h);
        gl.useProgram(extractProg);
        bindQuad(extLocs.pos);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
        gl.uniform1i(extLocs.sceneTex, 2);
        gl.uniform2f(extLocs.texelSize, 1.0 / sceneFbo.w, 1.0 / sceneFbo.h);
        gl.uniform1f(extLocs.threshold, activeSpace === "monolith" ? 0.68 : 0.74);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // PASS 3: Fast Separable 1/4-Res Gaussian Blur Ping-Pong (H + V)
        gl.useProgram(blurProg);
        bindQuad(blurLocs.pos);
        gl.bindFramebuffer(gl.FRAMEBUFFER, qFboB.fbo);
        gl.viewport(0, 0, qFboB.w, qFboB.h);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, qFboA.tex);
        gl.uniform1i(blurLocs.inputTex, 2);
        gl.uniform2f(blurLocs.dir, 1.85 / qFboA.w, 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        gl.bindFramebuffer(gl.FRAMEBUFFER, qFboA.fbo);
        gl.viewport(0, 0, qFboA.w, qFboA.h);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, qFboB.tex);
        gl.uniform1i(blurLocs.inputTex, 2);
        gl.uniform2f(blurLocs.dir, 0.0, 1.85 / qFboB.h);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // PASS 4: Fast Cinema Composite to Screen
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(compProg);
        bindQuad(compLocs.pos);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
        gl.uniform1i(compLocs.sceneTex, 2);

        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, qFboA.tex);
        gl.uniform1i(compLocs.bloomTex, 3);

        gl.uniform2f(compLocs.res, canvas.width, canvas.height);
        gl.uniform1f(compLocs.time, t);
        gl.uniform1f(compLocs.beat, elasticKick);
        const bloomStr =
          activeSpace === "prism"
            ? 0.54 + sectionLift * 0.18 + elasticKick * 0.11
            : activeSpace === "nebula"
              ? 0.56 + sectionLift * 0.18 + elasticKick * 0.16
              : activeSpace === "monolith"
                ? 0.44 + sectionLift * 0.16 + elasticKick * 0.10
                : 0.42 + sectionLift * 0.15 + elasticKick * 0.13;
        gl.uniform1f(compLocs.bloomStrength, bloomStr);
        gl.uniform1f(compLocs.transition, transitionRef.current);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (didResize || force) {
          gl.flush();
        }
      };

      const render = (now: number) => {
        raf = requestAnimationFrame(render);
        renderFrame(now, false);
      };

      const handleViewportInvalidated = () => {
        pendingResize = true;
        forceNextDraw = true;
        renderFrame(performance.now(), true);
      };

      const ro = new ResizeObserver(handleViewportInvalidated);
      ro.observe(canvas);
      window.addEventListener("resize", handleViewportInvalidated);
      window.addEventListener("focus", handleViewportInvalidated);
      document.addEventListener("visibilitychange", handleViewportInvalidated);

      // Re-upload active album cover whenever WebGL context initializes or reloads shaders
      if (coverUrlRef.current) {
        uploadCoverToGl.current?.(coverUrlRef.current);
      }

      renderFrame(performance.now(), true);
      raf = requestAnimationFrame(render);

      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        window.removeEventListener("resize", handleViewportInvalidated);
        window.removeEventListener("focus", handleViewportInvalidated);
        document.removeEventListener("visibilitychange", handleViewportInvalidated);
        canvas.removeEventListener("webglcontextlost", onContextLost);
        canvas.removeEventListener("webglcontextrestored", onContextRestored);
        if (!gl.isContextLost()) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.useProgram(null);
          gl.bindVertexArray(null);
          gl.bindBuffer(gl.ARRAY_BUFFER, null);
          for (let u = 0; u < 5; u++) {
            gl.activeTexture(gl.TEXTURE0 + u);
            gl.bindTexture(gl.TEXTURE_2D, null);
          }
          Object.values(programs).forEach((p) => {
            if (p) gl.deleteProgram(p.program);
          });
          if (extractProg) gl.deleteProgram(extractProg);
          if (blurProg) gl.deleteProgram(blurProg);
          if (compProg) gl.deleteProgram(compProg);
          destroyFbo(gl, sceneFbo);
          destroyFbo(gl, qFboA);
          destroyFbo(gl, qFboB);
          if (coverTexA) gl.deleteTexture(coverTexA);
          if (coverTexB) gl.deleteTexture(coverTexB);
          if (historyTex) gl.deleteTexture(historyTex);
          if (buf) gl.deleteBuffer(buf);
          if (vao) gl.deleteVertexArray(vao);
        }
        glRef.current = null;
        coverTexRef.current = null;
        prevCoverTexRef.current = null;
      };
    }, [
      telemetryRef,
      glRevision,
      PRISM_SINGULARITY_FRAG,
      LIQUID_VINYL_FRAG,
      ACOUSTIC_NEBULA_FRAG,
      KINETIC_MONOLITH_FRAG,
      POST_COMPOSITE_FRAG,
    ]);

    return <canvas key={`${ENGINE_REV}-${glRevision}`} ref={canvasRef} className="fluid-backdrop-canvas" />;
  },
);

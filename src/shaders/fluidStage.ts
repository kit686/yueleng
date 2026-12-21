export const FLUID_STAGE_VERT = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * 乐棱 — Architectural Prism Caustics & Acoustic Horizon Stage Shader
 * Combines:
 *  1. Lush James-Turrell-inspired color-field fluid light pools
 *  2. Angled optical glass prism refraction shafts with delicate chromatic dispersion
 *  3. Real-time 64-band luminous silk horizon soundwaves flowing organically across the stage
 *  4. Floating treble-reactive gallery light motes + archival fine grain
 */
export const FLUID_STAGE_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform vec3 u_primary;
uniform vec3 u_secondary;
uniform vec3 u_accent;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform float u_bloom;
uniform float u_seed;
uniform float u_spectrum[64];

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * snoise(p);
    p = rot * p * 1.90 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float sampleSpec(float x) {
  // Mirror from center outwards for balanced museum symmetry
  float sym = abs(x * 2.0 - 1.0);
  float idx = clamp(sym, 0.0, 1.0) * 63.0;
  int i0 = int(floor(idx));
  int i1 = min(i0 + 1, 63);
  int im = max(i0 - 1, 0);
  float f = fract(idx);
  float a = (u_spectrum[im] + 2.0 * u_spectrum[i0] + u_spectrum[i1]) * 0.25;
  float b = (u_spectrum[i0] + 2.0 * u_spectrum[i1] + u_spectrum[min(i1 + 1, 63)]) * 0.25;
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  float t = u_time * (0.11 + u_mid * 0.06) + u_seed * 11.3;

  // 1. Lush domain-warped liquid gallery field
  vec2 q = vec2(
    fbm(p * 1.05 + vec2(t * 0.48, -t * 0.30)),
    fbm(p * 1.05 + vec2(-t * 0.36, t * 0.42) + vec2(5.2, 1.3))
  );
  vec2 r = vec2(
    fbm(p * 1.25 + 1.55 * q + vec2(1.9, 8.4) + t * 0.24),
    fbm(p * 1.25 + 1.55 * q + vec2(8.1, 2.7) - t * 0.19)
  );
  float f = fbm(p * 1.0 + 1.45 * r);

  // Deep luminous base (richer than near-black so color fields feel truly sculptural)
  vec3 ground = mix(vec3(0.036, 0.038, 0.055), u_primary * 0.95, 0.85);

  float veil1 = smoothstep(-0.42, 0.82, f + u_bass * 0.28);
  float veil2 = smoothstep(0.05, 0.95, length(q) * 0.78 + f * 0.42);
  float veil3 = smoothstep(0.28, 1.02, dot(r, q) * 0.9 + 0.52 + u_treble * 0.32);

  vec3 col = ground;
  col = mix(col, u_primary * 1.52, veil1 * 0.78);
  col = mix(col, u_secondary * (0.88 + u_bloom * 0.38), veil2 * (0.58 + u_bloom * 0.25));
  col += u_accent * veil3 * (0.16 + u_bloom * 0.20 + u_bass * 0.12);

  // 2. Optical Prism Refraction Shafts (signature 乐棱 architectural light blades!)
  // Diagonal glass-prism caustics sweeping softly behind the stage
  vec2 prismUv = mat2(0.84, -0.54, 0.54, 0.84) * p;
  float beamBase = sin(prismUv.x * 3.2 + q.x * 1.6 - t * 0.55);
  float beamSharp = pow(max(0.0, beamBase * 0.5 + 0.5), 5.0);
  // Subtle chromatic prism split (warm / cool displacement)
  float beamWarm = pow(max(0.0, sin((prismUv.x + 0.045) * 3.2 + q.x * 1.6 - t * 0.55) * 0.5 + 0.5), 6.0);
  float beamCool = pow(max(0.0, sin((prismUv.x - 0.045) * 3.2 + q.x * 1.6 - t * 0.55) * 0.5 + 0.5), 6.0);
  float beamEnv = exp(-prismUv.y * prismUv.y * 1.45) * (0.12 + u_bloom * 0.18 + u_bass * 0.14);
  vec3 prismLight = u_secondary * beamCool * 1.15 + u_accent * beamWarm * 1.25 + mix(u_secondary, u_accent, 0.5) * beamSharp * 0.6;
  col += prismLight * beamEnv;

  // Sculptural warm spotlight anchored slightly left-of-center behind the artwork pedestal
  vec2 spotOffset = p - vec2(-0.22 * aspect, 0.03);
  float spotDist = length(spotOffset * vec2(0.85, 1.05));
  float spotGlow = exp(-spotDist * spotDist * (2.2 - u_bass * 0.55));
  col += mix(u_secondary, u_accent, 0.42) * spotGlow * (0.28 + u_bloom * 0.22 + u_bass * 0.16);

  // 3. Ethereal Acoustic Horizon Silk Waves (live 64-bin FFT flowing across lower gallery space)
  float spec = sampleSpec(uv.x);
  float specShift = sampleSpec(clamp(uv.x + 0.035, 0.0, 1.0));
  float horizonBase = 0.21;

  // Primary luminous silk wave
  float wave1Y = horizonBase
    + spec * (0.13 + u_bass * 0.06)
    + sin(uv.x * 9.0 + u_time * 1.15) * (0.012 + u_mid * 0.014)
    + cos(uv.x * 17.0 - u_time * 0.85) * 0.005;
  float dWave1 = abs(uv.y - wave1Y);
  float ribbon1Core = exp(-(dWave1 * dWave1) / 0.000018);
  float ribbon1Mist = exp(-(dWave1 * dWave1) / 0.00095) * 0.45;
  // Soft luminous reflection pool beneath the silk wave
  float belowGlow = smoothstep(wave1Y + 0.006, wave1Y - 0.14, uv.y)
    * smoothstep(0.0, 0.18, uv.y)
    * (0.12 + spec * 0.32);

  // Secondary counter-flowing prism harmonic wave
  float wave2Y = horizonBase - 0.025
    + specShift * (0.085 + u_mid * 0.04)
    + sin(uv.x * 7.0 - u_time * 0.92 + 1.6) * (0.016 + u_treble * 0.015);
  float dWave2 = abs(uv.y - wave2Y);
  float ribbon2Core = exp(-(dWave2 * dWave2) / 0.000028) * 0.65;
  float ribbon2Mist = exp(-(dWave2 * dWave2) / 0.0014) * 0.30;

  float edgeFadeX = smoothstep(0.0, 0.12, uv.x) * smoothstep(1.0, 0.88, uv.x);
  vec3 silkCol1 = mix(u_accent, vec3(1.0, 0.985, 0.95), clamp(spec * 0.6 + u_treble * 0.3, 0.0, 0.72));
  vec3 silkCol2 = mix(u_secondary, u_accent, 0.45);
  float waveVis = (0.38 + u_bloom * 0.45 + spec * 0.55) * edgeFadeX;

  col += silkCol1 * (ribbon1Core * 0.72 + ribbon1Mist * 0.42) * waveVis;
  col += silkCol2 * (ribbon2Core * 0.52 + ribbon2Mist * 0.35 + belowGlow * 0.48) * edgeFadeX;

  // 4. Delicate floating gallery light motes sparkling softly on treble
  vec2 moteGrid = p * 9.5 + vec2(0.0, -u_time * 0.09);
  vec2 cell = floor(moteGrid);
  vec2 gv = fract(moteGrid) - 0.5;
  float h = hash12(cell + u_seed);
  if (h > 0.74) {
    vec2 jitter = vec2(hash12(cell + 19.3) - 0.5, hash12(cell + 47.1) - 0.5) * 0.62;
    float md = length(gv - jitter);
    float twinkle = 0.4 + 0.6 * sin(u_time * (1.8 + h * 3.0) + h * 31.0);
    float spark = exp(-(md * md) / 0.0055) * twinkle * (0.14 + u_treble * 0.48 + u_bloom * 0.16);
    col += mix(u_accent, vec3(1.0), 0.5) * spark;
  }

  // 5. Inner bezel kiss (subtle architectural frame glow echoing the background edge halo!)
  vec2 edgeD = min(uv, 1.0 - uv);
  float minEdge = min(edgeD.x * aspect, edgeD.y);
  float bezelKiss = exp(-minEdge * 22.0) * (0.16 + u_bass * 0.18 + u_bloom * 0.12);
  col += mix(u_secondary, u_accent, 0.5) * bezelKiss;

  // Gentle museum vignette keeping corners rich without crushing into flat black
  float vig = smoothstep(1.52, 0.32, length(p));
  col *= mix(0.56, 1.0, vig);

  // Subtle archival print micro-grain (zero 8-bit banding)
  float grain = (hash12(gl_FragCoord.xy + fract(u_time) * 19.0) - 0.5) * 0.017;
  col = max(col + grain, 0.0);

  outColor = vec4(col, 1.0);
}
`;

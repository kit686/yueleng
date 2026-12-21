export type VisualSpaceId = "prism" | "vinyl" | "nebula" | "monolith";

export interface VisualSpaceMeta {
  id: VisualSpaceId;
  labelZh: string;
  labelEn: string;
  desc: string;
  hotkey: string;
}

export const VISUAL_SPACES: VisualSpaceMeta[] = [
  {
    id: "prism",
    labelZh: "棱镜奇点",
    labelEn: "PRISM",
    desc: "3D 切割光学水晶雕塑 · 物理色散与可控暗室辉光",
    hotkey: "1",
  },
  {
    id: "vinyl",
    labelZh: "液态黑胶",
    labelEn: "VINYL",
    desc: "3D 视差光学玻璃唱盘 · 可拖拽激光唱臂听音室",
    hotkey: "2",
  },
  {
    id: "nebula",
    labelZh: "声学星海",
    labelEn: "NEBULA",
    desc: "全域流体封面 · 光学折射声浪海与景深星尘",
    hotkey: "3",
  },
  {
    id: "monolith",
    labelZh: "长虹诗幕",
    labelEn: "GLASS",
    desc: "流体封面光学网格 · 建筑长虹玻璃与巨幕诗意歌词",
    hotkey: "4",
  },
];

export const PRISM_SPACE_VERT = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/** Shared uniforms & lightweight optical utility library (darkroom luminance governed + 3-octave fast fbm) */
const SHARED_GLSL_HEADER = `#version 300 es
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
uniform float u_beat;
uniform vec4 u_rhythm;         // x = elasticKick, y = snareSnap, z = subThump, w = rhythmPhase
uniform float u_seed;
uniform vec2 u_mouse;        // Normalized 0..1 smoothed cursor
uniform float u_centerMix;   // 0.0 = editorial side-stage, 1.0 = centered zen/empty hero
uniform float u_transition;  // 0..1 optical tidal wave on track/space switch
uniform float u_hdrMode;     // 1.0 = output linear scene to fast bloom FBO, 0.0 = direct tonemap fallback
uniform float u_spectrum[64];
uniform vec4 u_ripples[4];   // xy = uv, z = age (sec), w = active
uniform sampler2D u_coverTex;
uniform sampler2D u_historyTex; // 64x64 audio spectrum waterfall history (y=0 newest -> y=1 oldest)
uniform float u_hasCover;

const float PI = 3.14159265359;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Fast 3-octave FBM (silky smooth, 25% lighter GPU cost than 4-octave)
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.54;
  mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p = m * p * 2.02 + vec2(1.7, 9.2);
    a *= 0.48;
  }
  return v;
}

// Luminance-governed palette helpers so bright palettes like Alabaster NEVER flashbang the gallery!
float lumaOf(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 governColor(vec3 c, float maxLuma) {
  float l = lumaOf(c);
  return l > maxLuma ? c * (maxLuma / max(l, 0.001)) : c;
}

float sampleSpec(float x) {
  float sym = abs(fract(x) * 2.0 - 1.0);
  float idx = clamp(sym, 0.0, 1.0) * 63.0;
  int i0 = int(floor(idx));
  int i1 = min(i0 + 1, 63);
  return mix(u_spectrum[i0], u_spectrum[i1], fract(idx));
}

float sampleHistory(float x, float age) {
  float sym = abs(clamp(x, 0.0, 1.0) * 2.0 - 1.0);
  float tx = clamp(sym * 0.94 + 0.03, 0.01, 0.99);
  float ty = clamp(age, 0.01, 0.99);
  return texture(u_historyTex, vec2(tx, ty)).r;
}

vec3 boostVibrance(vec3 c, float sat) {
  float luma = lumaOf(c);
  return clamp(mix(vec3(luma), c, sat), 0.0, 1.2);
}

// Interactive dual-harmonic prismatic optical shockwaves triggered by canvas clicks
vec3 evalRipples(vec2 uv, float aspect) {
  vec3 sum = vec3(0.0);
  vec3 acc = governColor(u_accent, 0.84);
  vec3 sec = governColor(u_secondary, 0.58);
  for (int i = 0; i < 4; i++) {
    vec4 rp = u_ripples[i];
    if (rp.w < 0.5) continue;
    float age = rp.z;
    if (age > 2.2) continue;
    vec2 d = (uv - rp.xy) * vec2(aspect, 1.0);
    float dist = length(d);
    float ang = atan(d.y, d.x);
    float radius = pow(max(age, 0.0001), 0.82) * 0.72;
    float fade = exp(-age * 1.55) * smoothstep(0.0, 0.045, age);

    // Subtle angular caustic shimmer along the expanding liquid-prism wavefront
    float caustic = 0.84 + 0.16 * sin(ang * 10.0 - age * 5.2 + float(i) * 1.7);
    float disp = 0.014 * (0.65 + age * 0.35);
    float rRing = exp(-pow((dist - (radius + disp)) * 34.0, 2.0));
    float gRing = exp(-pow((dist -  radius        ) * 38.0, 2.0));
    float bRing = exp(-pow((dist - (radius - disp)) * 34.0, 2.0));
    vec3 prismRing = vec3(rRing, gRing, bRing) * mix(acc, vec3(1.06, 1.04, 1.02), 0.42) * caustic;

    // Secondary trailing harmonic echo ripple
    float echoR = radius * 0.72;
    float echoRing = exp(-pow((dist - echoR) * 44.0, 2.0)) * 0.42 * smoothstep(0.08, 0.25, age);
    float mist = exp(-pow((dist - radius) * 12.0, 2.0)) * 0.22;

    // Tactile birth optical spark right at tap point
    float birthFlash = exp(-dist * dist * 160.0) * exp(-age * 14.0) * 0.85;

    sum += (prismRing * 0.84 + mix(sec, acc, 0.55) * (mist + echoRing)) * fade
         + mix(acc, vec3(1.2), 0.55) * birthFlash;
  }
  return sum;
}

// Fast single-tap cover sampler (relies on GPU bilinear filtering / mipmaps instead of 5-tap loops)
vec3 sampleCoverFast(vec2 uv) {
  if (u_hasCover < 0.5) {
    float n = vnoise(uv * 3.0 + u_time * 0.08);
    return mix(governColor(u_primary, 0.22) * 1.3, governColor(u_secondary, 0.50), n);
  }
  return texture(u_coverTex, clamp(uv, 0.02, 0.98)).rgb;
}

// Lightweight 2-point swirling dynamic liquid cover mesh (4x fewer texture reads than 4-point blur!)
vec3 sampleFluidCoverMesh(vec2 uv, float t) {
  vec3 pri = governColor(u_primary, 0.20);
  vec3 sec = governColor(u_secondary, 0.46);
  vec3 acc = governColor(u_accent, 0.74);
  if (u_hasCover < 0.5) {
    float m = fbm(uv * 2.1 + vec2(t * 0.14, -t * 0.10));
    vec3 c = mix(pri * 1.15, sec * 1.15, smoothstep(0.18, 0.85, m));
    return mix(c, acc * 0.82, smoothstep(0.55, 0.98, m + u_bloom * 0.18) * 0.48);
  }
  vec2 c0 = rot2(t * 0.13) * (uv - 0.5) * 0.74 + 0.5 + vec2(sin(t * 0.22) * 0.12, cos(t * 0.18) * 0.10);
  vec2 c1 = rot2(-t * 0.10 + 1.9) * (uv - 0.5) * 0.64 + 0.5 + vec2(cos(t * 0.16) * 0.14, sin(t * 0.20) * 0.12);
  float blendA = smoothstep(0.22, 0.82, fbm(uv * 1.7 + vec2(t * 0.11, -t * 0.09)));
  vec3 mesh = mix(sampleCoverFast(c0), sampleCoverFast(c1), blendA);
  // Keep fluid cover rich & saturated while strictly preventing blinding white-out on bright album art
  return governColor(boostVibrance(mesh, 1.35), 0.58);
}

// Fast 2-octave optical caustics
float opticalCaustics(vec2 p, float t) {
  vec2 uv = p;
  float v = 0.0;
  float scale = 1.0;
  for (int i = 0; i < 2; i++) {
    vec2 q = uv * scale;
    q.x += sin(q.y * 1.7 + t * 0.85 + float(i) * 1.5) * 0.52;
    q.y += cos(q.x * 1.5 - t * 0.72 + float(i) * 2.1) * 0.52;
    float wave = abs(sin(q.x + q.y) * cos(q.x - q.y));
    v += pow(1.0 - clamp(wave, 0.0, 1.0), 4.8) / scale;
    uv = rot2(0.62) * uv + vec2(0.37, -0.29);
    scale *= 1.58;
  }
  return clamp(v * 0.72, 0.0, 1.2);
}

// Output stage with strict eye-comfortable darkroom exposure governance
vec3 finishSceneOutput(vec3 col, vec2 p, vec2 uv, float aspect) {
  vec3 sec = governColor(u_secondary, 0.52);
  vec3 acc = governColor(u_accent, 0.80);

  if (u_transition > 0.004) {
    // Cinematic diagonal prismatic lens sweep across the stage on track or space change
    float sweepCoord = uv.x * 0.84 + uv.y * 0.24;
    float pos = (1.0 - u_transition) * 1.12;
    float trFade = sin(clamp(u_transition, 0.0, 1.0) * PI) * 0.65;
    float wR = exp(-pow((sweepCoord - (pos + 0.024)) * 6.2, 2.0));
    float wG = exp(-pow((sweepCoord -  pos         ) * 6.8, 2.0));
    float wB = exp(-pow((sweepCoord - (pos - 0.024)) * 6.2, 2.0));
    vec3 prismSweep = vec3(wR, wG, wB) * mix(mix(sec, acc, 0.6), vec3(1.12, 1.10, 1.08), 0.35);
    col += prismSweep * trFade * 0.52;
  }

  // Subtle architectural inner glass edge luminescence
  vec2 edgeD = min(uv, 1.0 - uv);
  float minEdge = min(edgeD.x * aspect, edgeD.y);
  col += mix(sec, acc, 0.52) * exp(-minEdge * 30.0) * (0.11 + u_bass * 0.13 + u_beat * 0.11);

  if (u_hdrMode > 0.5) {
    // Soft headroom clamp (0..1.35) so RGBA8 FBO preserves clean shadows + crisp bright peaks
    return clamp(col * 0.85, 0.0, 1.0);
  }

  // Direct ACES tone mapping fallback
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = clamp(col, 0.0, 1.0);
  float vig = smoothstep(1.60, 0.30, length(p));
  col *= mix(0.56, 1.0, vig);
  float grain = (hash12(gl_FragCoord.xy + fract(u_time) * 23.0) - 0.5) * 0.014;
  return max(col + grain, 0.0);
}
`;

// ============================================================================
// SPACE 1: PRISM SINGULARITY 4.0 — True Dual-Interface Refractive Optical Crystal
//          + Internal Back-Face Caustics & Beer-Lambert Transmission
//          + Subpixel-Smooth Analytical 3D Platinum-Glass Orbital Rings
// ============================================================================
export const PRISM_SINGULARITY_FRAG = `${SHARED_GLSL_HEADER}

float sdOctahedron(vec3 p, float s) {
  p = abs(p);
  float m = p.x + p.y + p.z - s;
  vec3 q;
  if (3.0 * p.x < m) q = p.xyz;
  else if (3.0 * p.y < m) q = p.yzx;
  else if (3.0 * p.z < m) q = p.zxy;
  else return m * 0.57735027;
  float k = clamp(0.5 * (q.z - q.y + s), 0.0, s);
  return length(vec3(q.x, q.y - s + k, q.z - k));
}

// Smooth 3-tap floor spectrum sampler for silky horizon reflection
float sampleSpecSoft(float x) {
  return sampleSpec(x - 0.018) * 0.25 + sampleSpec(x) * 0.50 + sampleSpec(x + 0.018) * 0.25;
}

struct PrismParams {
  vec3 heroCenter;
  mat2 rotXZ;
  mat2 rotYZ;
  vec3 shard0;
  vec3 shard1;
  vec3 shard2;
  mat2 shardRot;
  float pulse;
  float twist;
};

// Pure central cathedral quartz crystal SDF (sculpted dual-octahedron with crisp diamond bevels)
float mapCore(vec3 p, PrismParams pr) {
  vec3 rel = p - pr.heroCenter;
  vec3 q = rel;
  q.xz = pr.rotXZ * q.xz;
  q.yz = pr.rotYZ * q.yz;
  // Poised architectural cathedral-quartz proportions
  q.y *= 0.88;
  vec3 qt = q;
  qt.xz = rot2(qt.y * pr.twist) * qt.xz;
  float oct1 = sdOctahedron(qt, pr.pulse) - 0.012;
  vec3 q2 = qt;
  q2.xz = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q2.xz;
  float oct2 = sdOctahedron(q2, pr.pulse * 0.965) - 0.012;
  return max(oct1, oct2 * 0.95);
}

// Combined SDF for central crystal + 3 dark-diamond satellite gems (rings are evaluated analytically!)
vec2 mapCrystalAndShards(vec3 p, PrismParams pr) {
  float core = mapCore(p, pr);
  float d = core;
  float matId = 1.0;

  vec3 s0 = p - pr.shard0;
  s0.xz = pr.shardRot * s0.xz;
  float ds = sdOctahedron(s0, 0.042) - 0.003;

  vec3 s1 = p - pr.shard1;
  s1.yz = pr.shardRot * s1.yz;
  ds = min(ds, sdOctahedron(s1, 0.036) - 0.003);

  vec3 s2 = p - pr.shard2;
  s2.xy = pr.shardRot * s2.xy;
  ds = min(ds, sdOctahedron(s2, 0.032) - 0.003);

  if (ds < d) {
    d = ds;
    matId = 3.0;
  }
  return vec2(d, matId);
}

vec3 calcCoreNormal(vec3 p, PrismParams pr, float eps) {
  vec2 e = vec2(eps, -eps);
  return normalize(
    e.xyy * mapCore(p + e.xyy, pr) +
    e.yyx * mapCore(p + e.yyx, pr) +
    e.yxy * mapCore(p + e.yxy, pr) +
    e.xxx * mapCore(p + e.xxx, pr)
  );
}

vec3 calcSceneNormal(vec3 p, PrismParams pr) {
  vec2 e = vec2(0.0020, -0.0020);
  return normalize(
    e.xyy * mapCrystalAndShards(p + e.xyy, pr).x +
    e.yyx * mapCrystalAndShards(p + e.yyx, pr).x +
    e.yxy * mapCrystalAndShards(p + e.yxy, pr).x +
    e.xxx * mapCrystalAndShards(p + e.xxx, pr).x
  );
}

// Luxury darkroom watch/jewelry studio environment:
// Deep velvet negative-fill + slender architectural softbox light bars (NEVER floods flat facets solid white!)
vec3 sampleCrystalStudioEnv(vec3 dir, vec2 baseUv, vec3 pri, vec3 sec, vec3 acc) {
  float t = u_time * 0.20;
  // Smooth continuous darkroom horizon gradient so every flat facet carries a silky tonal sweep
  float gradY = smoothstep(-0.85, 0.90, dir.y);
  float sweep = 0.5 + 0.5 * sin(dir.x * 2.4 + dir.y * 1.9 + t);
  vec3 env = mix(vec3(0.010, 0.013, 0.024), pri * 0.65, 0.68);
  env = mix(env, sec * 0.68, smoothstep(0.28, 0.92, sweep) * 0.45 * (0.45 + 0.55 * gradY));

  if (u_hasCover > 0.5) {
    vec2 envUv = clamp(baseUv + dir.xy * 0.34, 0.03, 0.97);
    vec3 cov = governColor(boostVibrance(sampleCoverFast(envUv), 1.40), 0.56);
    env = mix(env, cov * 0.95, 0.66);
  }

  // Slender architectural studio light strips (watch/crystal photography lighting -> crisp linear glints!)
  float bar1 = exp(-pow(dir.x * 0.72 - dir.y * 0.68 - 0.34, 2.0) * 165.0) * smoothstep(-0.1, 0.85, dir.z);
  float bar2 = exp(-pow(dir.x * 0.55 + dir.y * 0.84 + 0.44, 2.0) * 130.0) * smoothstep(-0.2, 0.85, dir.z);
  float rimSlit = exp(-pow(dir.y - 0.52, 2.0) * 170.0) * smoothstep(0.15, 0.92, dir.z);
  float pinpoint = pow(max(dot(dir, normalize(vec3(0.58, 0.74, 0.36))), 0.0), 110.0);

  env += vec3(1.12, 1.09, 1.05) * bar1 * 0.78;
  env += mix(acc, vec3(0.62, 0.90, 1.0), 0.52) * bar2 * 0.68;
  env += mix(vec3(0.95, 0.94, 0.98), acc, 0.35) * rimSlit * 0.52;
  env += vec3(1.25, 1.22, 1.18) * pinpoint * 0.75;
  return env;
}

// Physically-refracted background scene lookup so the real fluid album cover magnifies & bends THROUGH the crystal!
vec3 sampleRefractedBackdrop(vec2 uv, vec3 rd, vec3 rdOut, vec3 pri, vec3 sec, vec3 acc, float t) {
  vec2 offset = (rdOut.xy - rd.xy) * 0.46;
  vec2 rUv = clamp(uv + offset, 0.02, 0.98);
  vec3 throughBg = sampleCrystalStudioEnv(rdOut, uv, pri, sec, acc) * 0.68;
  if (u_hasCover > 0.5) {
    vec3 cov = sampleFluidCoverMesh(rUv, t * 0.34);
    vec3 sharpCov = governColor(boostVibrance(sampleCoverFast(rUv), 1.44), 0.64);
    vec3 refractedCov = mix(cov, sharpCov, 0.56);
    // Keep studio light bars glinting on top of the refracted album cover!
    throughBg = mix(throughBg, refractedCov * 1.12, 0.62) + throughBg * 0.42;
  }
  return throughBg;
}

// Smooth single-channel physical exit-ray evaluation (C∞ smooth Fresnel blend prevents blocky TIR jumps!)
vec3 traceExitChannel(
  vec3 rdIn,
  vec3 N2,
  float eta,
  vec2 uv,
  vec3 rd,
  vec3 pri,
  vec3 sec,
  vec3 acc,
  float t
) {
  vec3 reflIn = reflect(rdIn, N2);
  vec3 internalRefl = sampleCrystalStudioEnv(reflIn, uv, pri, sec, acc);

  float cosIn = clamp(dot(-rdIn, N2), 0.0, 1.0);
  // Smooth critical-angle approach factor for optical quartz (sin theta_c = 1/eta ≈ 0.65 -> cos_c ≈ 0.76)
  float cosCrit = sqrt(max(1.0 - 1.0 / (eta * eta), 0.001));
  float backFresnel = 0.06 + 0.94 * pow(1.0 - smoothstep(cosCrit * 0.96, 1.0, cosIn), 2.2);

  vec3 rdOut = refract(rdIn, N2, eta);
  if (dot(rdOut, rdOut) < 0.001) {
    return internalRefl;
  }
  vec3 trans = sampleRefractedBackdrop(uv, rd, rdOut, pri, sec, acc, t);
  return mix(trans, internalRefl, clamp(backFresnel, 0.06, 0.96));
}

// Subpixel-smooth analytical 3D optical platinum-glass orbital ring (ZERO jagged aliasing, exact depth!)
struct RingEval {
  vec3 light;
  float depth;
  float alpha;
};

RingEval evalAnalyticalRing(
  vec3 ro,
  vec3 rd,
  vec3 center,
  vec3 U,
  vec3 V,
  vec3 N,
  float R,
  float coreW,
  float speed,
  float phaseSeed,
  vec3 sec,
  vec3 acc,
  float t
) {
  RingEval outR;
  outR.light = vec3(0.0);
  outR.depth = 999.0;
  outR.alpha = 0.0;

  float denom = dot(rd, N);
  vec3 q;
  if (abs(denom) > 0.06) {
    float tPlane = dot(center - ro, N) / denom;
    if (tPlane <= 0.05) return outR;
    q = (ro + rd * tPlane) - center;
  } else {
    float tC = dot(center - ro, rd);
    vec3 qRaw = (ro + rd * tC) - center;
    q = qRaw - N * dot(qRaw, N);
  }

  float qLen = length(q);
  if (qLen < 0.001) return outR;

  vec3 qDir = q / qLen;
  vec3 pCircle = center + qDir * R;
  vec3 toP = pCircle - ro;
  float tRing = dot(toP, rd);
  if (tRing <= 0.1) return outR;

  float dTube = length(toP - rd * tRing);
  if (dTube > 0.12) return outR;

  // Pixel-footprint aware width guarantees razor-smooth subpixel AA at every angle
  float pxWorld = tRing / (1.72 * max(u_res.y, 1.0));
  float w = max(coreW, pxWorld * 1.55);
  float disp = w * (0.58 + u_beat * 0.45);

  // Subtle RGB prismatic optical fringe on the slender glass-platinum orbit
  float coreR = exp(-pow((dTube - disp) / w, 2.0));
  float coreG = exp(-pow( dTube         / w, 2.0));
  float coreB = exp(-pow((dTube + disp) / w, 2.0));
  vec3 dispCore = vec3(coreR, coreG, coreB);

  float aura = exp(-pow(dTube / (w * 6.5), 2.0));

  // Angular coordinate around the 3D circle for traveling light comets & anisotropic speculars
  float ang = atan(dot(qDir, V), dot(qDir, U));
  float comet1 = pow(0.5 + 0.5 * cos(ang - t * speed + phaseSeed), 14.0);
  float comet2 = pow(0.5 + 0.5 * cos(ang + PI - t * speed * 0.85 + phaseSeed), 18.0);
  float audioRipple = 0.72 + 0.28 * sin(ang * 6.0 - t * 2.2) * (0.35 + u_treble * 0.85);

  // Natural 3D front-vs-back atmospheric perspective depth cue
  float tCenter = length(center - ro);
  float depthCue = clamp(1.12 - (tRing - tCenter) * 0.48, 0.26, 1.24);

  // Subtle metallic grazing highlight where tangent aligns with overhead studio key light
  vec3 tangent = normalize(cross(N, qDir) + vec3(1e-5));
  float aniso = pow(1.0 - abs(dot(tangent, normalize(vec3(0.45, 0.75, 0.48)))), 4.0);

  vec3 ringTint = mix(sec * 0.90, mix(acc, vec3(1.18, 1.15, 1.12), 0.52), 0.55 + aniso * 0.35);
  vec3 cometCol = mix(acc, vec3(1.32, 1.28, 1.24), 0.62);

  vec3 colRing = dispCore * ringTint * (0.46 + aniso * 0.42) * audioRipple
               + ringTint * aura * (0.14 + u_bloom * 0.08)
               + cometCol * (coreG * 0.95 + aura * 0.42) * (comet1 + comet2 * 0.72) * (0.65 + u_beat * 0.65 + u_treble * 0.45);

  outR.light = colRing * depthCue;
  outR.depth = tRing;
  outR.alpha = clamp(coreG * 0.82 * depthCue, 0.0, 0.88);
  return outR;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = u_time * 0.32 + u_seed * 3.1;

  vec3 pri = governColor(u_primary, 0.16);
  vec3 sec = governColor(u_secondary, 0.44);
  vec3 acc = governColor(u_accent, 0.74);

  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float rhythmPhase = u_rhythm.w;

  // Clean right-side editorial showcase (never invades left-side lyrics!) or centered hero in zen/empty mode
  float heroX = mix(0.62, 0.0, u_centerMix);
  vec2 heroScreen = vec2(mix(0.26 * aspect, 0.0, u_centerMix), 0.02);

  // 1. Deep Obsidian Darkroom × Full-Resolution Fluid Album Cover Backdrop (with radial subwoofer zoom-pulse!)
  vec2 heroUv = vec2(mix(0.76, 0.5, u_centerMix), 0.52);
  vec2 pulsedUv = (uv - heroUv) * (1.0 - beatKick * 0.038 - subThump * 0.018) + heroUv;
  float nBg = fbm(p * 1.15 + vec2(t * 0.18 + rhythmPhase * 0.12, -t * 0.14));
  vec3 bg = mix(vec3(0.012, 0.014, 0.024), pri * 0.74, 0.76);
  bg = mix(bg, sec * (0.28 + u_bloom * 0.14 + beatKick * 0.12), smoothstep(0.25, 0.92, nBg) * 0.44);

  if (u_hasCover > 0.5) {
    vec3 covBg = sampleFluidCoverMesh(pulsedUv, u_time * 0.34 + rhythmPhase * 0.18);
    bg = mix(bg, covBg * (0.28 + subThump * 0.08), 0.44);
  }

  // Real physical optical caustics & spectral prism beams surging boldly with kicks & snares!
  vec2 rayD = p - heroScreen;
  float rayAng = atan(rayD.y, rayD.x);
  float rayDist = length(rayD);
  float caust = opticalCaustics(p * 1.68 + (u_mouse - 0.5) * 0.18, u_time * 0.46 + rhythmPhase * 0.35);
  float caustMask = exp(-rayDist * rayDist * (1.15 - beatKick * 0.30));
  bg += mix(sec, acc, 0.52) * caust * caustMask * (0.075 + subThump * 0.14 + beatKick * 0.22);

  // Beat-triggered expanding prismatic acoustic pressure ring radiating outward from the crystal!
  float shockR = 0.28 + (1.0 - clamp(beatKick, 0.0, 1.0)) * 0.72;
  float shockEnv = smoothstep(0.06, 0.28, beatKick) * exp(-rayDist * 1.35);
  float sR = exp(-pow((rayDist - (shockR + 0.018)) * 24.0, 2.0));
  float sG = exp(-pow((rayDist -  shockR         ) * 28.0, 2.0));
  float sB = exp(-pow((rayDist - (shockR - 0.018)) * 24.0, 2.0));
  bg += vec3(sR, sG, sB) * mix(acc, vec3(1.12, 1.10, 1.08), 0.40) * shockEnv * 0.38;

  // Dispersed spectral light rays fanning out from crystal facets (whip & flare on snares and kicks!)
  float fanPhase = rayAng * 5.0 + t * 0.36 + rhythmPhase * 0.45;
  float fanR = pow(max(0.0, sin(fanPhase + 0.09 + beatKick * 0.08) * 0.5 + 0.5), 5.5);
  float fanG = pow(max(0.0, sin(fanPhase                         ) * 0.5 + 0.5), 5.5);
  float fanB = pow(max(0.0, sin(fanPhase - 0.09 - beatKick * 0.08) * 0.5 + 0.5), 5.5);
  float fanMask = exp(-rayDist * (2.05 - beatKick * 0.45)) * smoothstep(0.12, 0.40, rayDist);
  vec3 spectralFan = mix(mix(sec, acc, 0.5), vec3(fanR, fanG, fanB), 0.52) * vec3(fanR, fanG, fanB);
  bg += spectralFan * fanMask * (0.10 + u_bloom * 0.12 + beatKick * 0.26 + snareSnap * 0.16);

  // Gentle velvet reading pocket on the left editorial side so lyrics stay effortlessly legible
  float leftPocket = (1.0 - u_centerMix) * exp(-pow((uv.x - 0.28) * 2.1, 2.0)) * exp(-pow((uv.y - 0.52) * 1.6, 2.0));
  bg *= mix(1.0, 0.72, leftPocket);
  bg = governColor(bg, 0.28 + beatKick * 0.08);

  // 2. Camera & Bold Elastic Rhythm-Driven Crystal Rig
  vec3 ro = vec3(0.0, 0.0, 4.15);
  vec3 rd = normalize(vec3(p, -1.72));
  // On heavy kicks, the crystal physically punches forward in Z + levitates elastically in Y!
  vec3 heroCenter = vec3(
    heroX + sin(rhythmPhase * 1.3) * 0.018 * subThump,
    0.04 + 0.024 * sin(t * 1.15) + beatKick * 0.068,
    beatKick * 0.34 + subThump * 0.14
  );

  vec2 mOff = (u_mouse - 0.5) * 1.10;
  PrismParams pr;
  pr.heroCenter = heroCenter;
  // Gyroscopic spin surge + torsional crystal twist on every kick & snare!
  pr.rotXZ = rot2(t * 0.36 + rhythmPhase * 0.62 + beatKick * 0.26 + mOff.x * 0.85);
  pr.rotYZ = rot2(0.22 * sin(t * 0.38) + (beatKick - snareSnap) * 0.22 - mOff.y * 0.68);
  pr.shardRot = rot2(t * 1.15 + rhythmPhase * 1.45);
  pr.pulse = 0.59 + subThump * 0.135 + beatKick * 0.165;
  pr.twist = 0.16 + u_mid * 0.58 + beatKick * 0.50 + snareSnap * 0.28 + sin(t * 0.68) * 0.10;

  // Compact jewel satellites sling outward elastically on bass kicks and snap back in!
  float a0 = t * 0.55 + rhythmPhase * 0.62;
  float a1 = t * 0.72 + rhythmPhase * 0.78 + 2.094;
  float a2 = t * 0.88 + rhythmPhase * 0.92 + 4.188;
  float sling = 1.0 + beatKick * 0.26 + subThump * 0.10;
  pr.shard0 = heroCenter + vec3(cos(a0) * 0.76 * sling, sin(a0 * 1.3) * 0.34 * sling, sin(a0) * 0.56);
  pr.shard1 = heroCenter + vec3(cos(a1) * 0.85 * sling, sin(a1 * 1.3 + 1.0) * 0.34 * sling, sin(a1) * 0.62);
  pr.shard2 = heroCenter + vec3(cos(a2) * 0.90 * sling, sin(a2 * 1.3 + 2.0) * 0.32 * sling, sin(a2) * 0.66);

  // Precompute orthonormal bases for twin analytical 3D optical rings (pitch & expand boldly on beats!)
  vec3 r1N = normalize(vec3(
    sin(0.55 + mOff.x * 0.32 + beatKick * 0.24) * cos(t * 0.18 + rhythmPhase * 0.22),
    cos(1.06 - mOff.y * 0.32 - snareSnap * 0.22),
    sin(1.06 - mOff.y * 0.32) * 0.68
  ));
  vec3 r1U = normalize(cross(abs(r1N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), r1N));
  vec3 r1V = cross(r1N, r1U);

  vec3 r2N = normalize(vec3(
    -cos(0.68 - mOff.x * 0.24 - snareSnap * 0.26) * 0.75,
    sin(0.76 + mOff.y * 0.26 + beatKick * 0.26),
    cos(0.76 + mOff.y * 0.26) * 0.72
  ));
  vec3 r2U = normalize(cross(abs(r2N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), r2N));
  vec3 r2V = cross(r2N, r2U);

  float ring1R = 0.80 + subThump * 0.15 + beatKick * 0.20;
  float ring2R = 0.95 + u_mid * 0.13 + snareSnap * 0.18 + beatKick * 0.09;
  float ringClock = t + rhythmPhase * 0.45;
  RingEval ring1 = evalAnalyticalRing(ro, rd, heroCenter, r1U, r1V, r1N, ring1R, 0.0046 + beatKick * 0.0022, 1.25, 0.4, sec, acc, ringClock);
  RingEval ring2 = evalAnalyticalRing(ro, rd, heroCenter, r2U, r2V, r2N, ring2R, 0.0032 + snareSnap * 0.0020, -0.95, 2.5, sec, acc, ringClock);

  // 3. Dynamic Bounding-Sphere Accelerated Dual-Interface Crystal Raymarch (expands cleanly with kicks!)
  vec3 oc = ro - heroCenter;
  float b = dot(oc, rd);
  float boundR = 1.20 + beatKick * 0.26 + subThump * 0.10;
  float c = dot(oc, oc) - boundR * boundR;
  float disc = b * b - c;

  vec3 col = bg;
  float crystalDepth = 999.0;
  vec3 crystalTrans = vec3(1.0);

  if (disc > 0.0) {
    float sq = sqrt(disc);
    float tStart = max(0.0, -b - sq);
    float tEnd = -b + sq;

    float td = tStart;
    float minD = 99.0;
    float matHit = 0.0;
    bool hit = false;

    for (int i = 0; i < 28; i++) {
      vec3 pos = ro + rd * td;
      vec2 res = mapCrystalAndShards(pos, pr);
      minD = min(minD, res.x);
      if (res.x < 0.0020) {
        hit = true;
        matHit = res.y;
        break;
      }
      td += res.x * 0.92;
      if (td > tEnd) break;
    }

    // Soft atmospheric crystal aura seamlessly feathered to zero at bounding sphere rim
    float boundFade = smoothstep(0.0, 0.48, disc);
    float crystalAura = exp(-minD * 7.8) * boundFade;
    col += mix(sec, acc, 0.55) * crystalAura * (0.10 + u_bloom * 0.09 + u_beat * 0.12);

    // Subpixel edge anti-alias rim kiss for near-miss grazing rays
    float pxNear = max(tStart, 2.8) / (1.72 * max(u_res.y, 1.0));
    float aaGlow = smoothstep(pxNear * 2.8, 0.0, minD) * boundFade;

    if (hit) {
      crystalDepth = td;
      vec3 hitPos = ro + rd * td;
      vec3 N1 = matHit < 2.0 ? calcCoreNormal(hitPos, pr, 0.0020) : calcSceneNormal(hitPos, pr);
      float ndotv = clamp(dot(N1, -rd), 0.0, 1.0);
      // Physical optical quartz Schlick Fresnel (IOR ~ 1.54)
      float fresnel = 0.055 + 0.945 * pow(1.0 - ndotv, 4.2);

      // Diamond-cut facet ridge curvature (illuminates razor-crisp geometric cut edges!)
      float facetEdge = 0.0;
      if (matHit < 2.0) {
        vec3 Nwide = calcCoreNormal(hitPos, pr, 0.015);
        facetEdge = smoothstep(0.05, 0.40, length(N1 - Nwide));
      } else {
        facetEdge = pow(1.0 - ndotv, 2.4) * 0.90;
      }

      // Clean 18-step internal trace with ZERO overshoot to find exact back-face exit & thickness!
      float disp = 0.042 + u_mid * 0.048 + beatKick * 0.095 + snareSnap * 0.065;
      vec3 rdIn = refract(rd, N1, 1.0 / 1.54);
      if (dot(rdIn, rdIn) < 0.001) rdIn = rd;

      float thickness = 0.36;
      vec3 N2 = -N1;
      float backEdge = 0.0;
      if (matHit < 2.0) {
        vec3 pIn = hitPos - N1 * 0.014;
        float tIn = 0.035;
        for (int j = 0; j < 18; j++) {
          float dIn = -mapCore(pIn + rdIn * tIn, pr);
          if (dIn < 0.0025) break;
          tIn += max(dIn * 0.85, 0.003);
          if (tIn > 1.65) break;
        }
        vec3 exitPos = pIn + rdIn * tIn;
        thickness = clamp(tIn, 0.05, 1.45);
        N2 = -calcCoreNormal(exitPos, pr, 0.0030);
        // Back-face cut ridge visible refracted INSIDE the translucent crystal!
        vec3 N2wide = -calcCoreNormal(exitPos, pr, 0.018);
        backEdge = smoothstep(0.08, 0.46, length(N2 - N2wide));
      } else {
        thickness = 0.14;
      }

      // C∞ smooth per-channel RGB dispersion through back facets (zero blocky TIR jumps!)
      vec3 cR = traceExitChannel(rdIn, N2, 1.48 - disp, uv, rd, pri, sec, acc, u_time);
      vec3 cG = traceExitChannel(rdIn, N2, 1.54,        uv, rd, pri, sec, acc, u_time);
      vec3 cB = traceExitChannel(rdIn, N2, 1.60 + disp, uv, rd, pri, sec, acc, u_time);
      vec3 refracted = vec3(cR.r, cG.g, cB.b);

      // Physical Beer-Lambert smoked-quartz transmission: clear luminous thin facets, deep jewel heart!
      vec3 jewelTint = mix(vec3(0.56, 0.68, 0.84), governColor(boostVibrance(mix(sec, acc, 0.42), 1.32), 0.78) + 0.12, 0.50);
      vec3 absorbSigma = (1.0 - clamp(jewelTint, 0.20, 0.90)) * 1.95;
      crystalTrans = exp(-thickness * absorbSigma);
      refracted *= mix(crystalTrans, vec3(0.95), 0.14);

      // Subtle architectural internal back-ridge refraction gleam (shows real 3D hollow/solid crystal geometry inside!)
      vec3 prismSpectrum = 0.52 + 0.48 * cos(vec3(0.0, 2.094, 4.188) + ndotv * 5.8 + thickness * 3.6 + u_time * 0.55);
      vec3 backRidgeGlow = mix(mix(sec, acc, 0.6), prismSpectrum, 0.42) * backEdge * mix(crystalTrans, vec3(1.0), 0.35) * (0.28 + u_treble * 0.24 + u_beat * 0.20);

      // Subtle living liquid-light core heart pulsing boldly inside the crystal on bass kicks!
      float innerCore = exp(-pow(thickness - 0.78, 2.0) * 4.5) * (0.10 + subThump * 0.24 + beatKick * 0.28 + u_bloom * 0.12);
      refracted += mix(sec, acc, 0.58) * innerCore + backRidgeGlow * (1.0 + snareSnap * 0.85 + beatKick * 0.65);

      // Front-surface architectural studio reflection + finite-distance glass speculars (Fresnel-weighted!)
      // Using finite-distance studio lamps + Fresnel weighting prevents flat front facets from ever flashing solid white paper!
      vec3 reflDir = normalize(reflect(rd, N1) + (hitPos - heroCenter) * 0.22);
      vec3 reflected = sampleCrystalStudioEnv(reflDir, uv, pri, sec, acc);

      vec3 lampPos1 = heroCenter + vec3(mOff.x * 2.2 + 1.35, mOff.y * 1.8 + 1.55, 2.15);
      vec3 lampPos2 = heroCenter + vec3(-1.85, -1.05, 1.75);
      vec3 lightDir1 = normalize(lampPos1 - hitPos);
      vec3 lightDir2 = normalize(lampPos2 - hitPos);
      float spec1 = pow(max(dot(N1, normalize(lightDir1 - rd)), 0.0), 180.0);
      float spec2 = pow(max(dot(N1, normalize(lightDir2 - rd)), 0.0), 64.0);
      float rimFire = pow(1.0 - ndotv, 4.4);
      // Real glass reflects only ~4.5% head-on and blazes at grazing angles & beveled edges
      float glassSpecWeight = mix(0.18, 1.0, clamp(fresnel * 1.45 + facetEdge * 0.85, 0.0, 1.0));

      vec3 crystalCol = mix(refracted, reflected * 0.88, clamp(fresnel * 0.78 + 0.04, 0.0, 0.84));

      // Restrained, surgical luxury prism dispersion strictly on cut bevel edges & grazing rim — ignites boldly on beats!
      vec3 bevelCol = mix(vec3(1.16, 1.14, 1.12), prismSpectrum, 0.42 + beatKick * 0.22);
      crystalCol += bevelCol * facetEdge * (0.40 + u_treble * 0.34 + beatKick * 0.55 + snareSnap * 0.48);
      crystalCol += mix(sec, acc, 0.55) * rimFire * (0.34 + u_bloom * 0.22 + beatKick * 0.35);
      crystalCol += prismSpectrum * rimFire * (0.22 + u_treble * 0.28 + beatKick * 0.44 + snareSnap * 0.32);
      crystalCol += vec3(1.36, 1.33, 1.28) * spec1 * glassSpecWeight * (0.90 + u_treble * 0.45 + snareSnap * 0.45);
      crystalCol += mix(acc, vec3(0.62, 0.92, 1.0), 0.48) * spec2 * glassSpecWeight * (0.48 + beatKick * 0.36);

      if (matHit >= 2.5) {
        // Exquisite dark obsidian-diamond satellite jewels with sharp silver-prism bevel fire (not matte gray!)
        vec3 gemBody = mix(vec3(0.03, 0.04, 0.07), refracted * 0.55 + reflected * 0.65, 0.68);
        crystalCol = gemBody
                   + bevelCol * facetEdge * 0.62
                   + mix(acc, prismSpectrum, 0.45) * rimFire * 0.75
                   + vec3(1.45, 1.42, 1.38) * spec1 * 1.15;
      }

      // Smooth outer silhouette blend eliminates any jagged pasted-on cutout edge!
      float silBlend = smoothstep(0.0, 0.06, ndotv);
      col = mix(col + mix(acc, vec3(1.0), 0.35) * 0.16, crystalCol, mix(0.72, 0.98, silBlend));
    } else if (aaGlow > 0.005) {
      col += mix(acc, vec3(1.15, 1.12, 1.08), 0.42) * aaGlow * 0.24;
    }
  }

  // 4. Composite Analytical 3D Orbital Rings with True Crystal Front/Back Depth Occlusion!
  float r1Vis = ring1.depth < crystalDepth ? 1.0 : 0.26;
  float r2Vis = ring2.depth < crystalDepth ? 1.0 : 0.26;
  vec3 r1Col = ring1.depth < crystalDepth ? ring1.light : ring1.light * mix(crystalTrans, vec3(1.0), 0.35);
  vec3 r2Col = ring2.depth < crystalDepth ? ring2.light : ring2.light * mix(crystalTrans, vec3(1.0), 0.35);
  col += r1Col * r1Vis + r2Col * r2Vis;

  // 5. Lower Gallery-Floor Silky Prismatic Acoustic Reflection Horizon (surges boldly with sub-bass!)
  float specV = sampleSpecSoft(uv.x);
  float horizonY = 0.160 + specV * (0.105 + subThump * 0.068 + beatKick * 0.052) + sin(uv.x * 7.5 + u_time * 1.15 + rhythmPhase * 0.6) * (0.005 + beatKick * 0.007);
  float dRib = uv.y - horizonY;
  float edgeFade = smoothstep(0.0, 0.14, uv.x) * smoothstep(1.0, 0.86, uv.x);
  float ribDisp = 0.0018 * (0.55 + specV + beatKick * 0.95);
  vec3 silkCore = vec3(
    exp(-pow((dRib - ribDisp) / 0.0024, 2.0)),
    exp(-pow( dRib            / 0.0022, 2.0)),
    exp(-pow((dRib + ribDisp) / 0.0024, 2.0))
  );
  float silkMist = exp(-pow(dRib / 0.026, 2.0)) * 0.24;
  vec3 silkTint = mix(acc, vec3(1.16, 1.13, 1.09), 0.42);
  col += (silkCore * silkTint * 0.78 + mix(sec, acc, 0.55) * silkMist) * edgeFade * (0.28 + specV * 0.72 + beatKick * 0.42 + u_bloom * 0.20);

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// SPACE 2: LIQUID VINYL 5.0 — Tokyo / B&O Architectural Hi-Fi Listening Gallery
//          3D Sculpted Acoustic Slats × Dispersive Optical Vinyl Ripples × Gallery Spotlight
// ============================================================================
export const LIQUID_VINYL_FRAG = `${SHARED_GLSL_HEADER}

float sampleVinylSpecSoft(float x) {
  return sampleSpec(x - 0.018) * 0.25 + sampleSpec(x) * 0.50 + sampleSpec(x + 0.018) * 0.25;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 mOff = u_mouse - 0.5;
  float t = u_time * 0.20 + u_seed * 4.7;

  vec3 pri = governColor(u_primary, 0.17);
  vec3 sec = governColor(u_secondary, 0.44);
  vec3 acc = governColor(u_accent, 0.74);

  vec2 vinylCenter = vec2(mix(-0.22 * aspect, 0.0, u_centerMix), 0.02);
  vec2 dv = p - vinylCenter;
  float r = length(dv);
  float ang = atan(dv.y, dv.x);
  float sp = sampleVinylSpecSoft(ang / (2.0 * PI) + 0.5 + u_time * 0.018);

  // 1. Concentric Optical Wave Field radiating boldly from the glass platter (refracts the gallery wall!)
  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float rhythmPhase = u_rhythm.w;

  float rippleEnv = smoothstep(0.16, 0.34, r) * exp(-r * (1.42 - beatKick * 0.25));
  float wavePhase = r * 28.0 - u_time * 2.65 - rhythmPhase * 1.45 - sp * 2.4;
  float radialRefract = cos(wavePhase) * rippleEnv * (0.012 + subThump * 0.018 + beatKick * 0.022);
  vec2 radialDir = dv / max(r, 0.001);

  // 2. Full-Resolution Fluid Album Cover Ambient Reflection on Deep Darkroom Gallery Wall
  float q = fbm(p * 1.05 + vec2(t * 0.18, -t * 0.14));
  vec3 col = mix(vec3(0.010, 0.011, 0.017), pri * 0.64, 0.78);

  if (u_hasCover > 0.5) {
    vec2 coverScale = aspect >= 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
    vec2 baseCovUv = (uv - 0.5) * coverScale * 0.90 + 0.5 - mOff * 0.022 + radialDir * radialRefract;
    vec3 fluidCov = sampleFluidCoverMesh(uv * 0.86 + 0.07 + radialDir * radialRefract * 0.7, u_time * 0.28);
    vec3 softCov = governColor(boostVibrance(mix(sampleCoverFast(baseCovUv), fluidCov, 0.62), 1.28), 0.44);
    col = mix(col, softCov * 0.48, 0.62);
  } else {
    col = mix(col, sec * 0.42, smoothstep(0.18, 0.90, q) * 0.52);
  }

  // 3. 3D Architectural Acoustic Wall Slats (deep walnut/obsidian listening lounge with grazing spotlight!)
  float slatCount = clamp(floor(u_res.x / 24.0), 32.0, 68.0);
  float slatCoord = uv.x * slatCount + mOff.x * 0.35;
  float slatLocal = fract(slatCoord) * 2.0 - 1.0; // -1..+1 across each acoustic rib
  float slatMask = smoothstep(0.96, 0.76, abs(slatLocal)); // recessed dark acoustic felt groove between slats
  float slatNx = slatLocal * 0.78;
  float slatNz = sqrt(max(1.0 - slatNx * slatNx, 0.12));
  vec3 slatN = normalize(vec3(slatNx, 0.0, slatNz));

  // Directional grazing illumination from the turntable's luminous rim onto every slat bevel!
  vec3 toDeck = normalize(vec3(vinylCenter.x - p.x, (vinylCenter.y - p.y) * 0.5, 0.55));
  float deckSlatLit = max(dot(slatN, toDeck), 0.0) * exp(-r * 1.35);
  // Overhead gallery track spotlight grazing the slats
  vec3 toSpot = normalize(vec3((vinylCenter.x - 0.18) - p.x, 0.85 - p.y, 0.65));
  float spotSlatLit = pow(max(dot(slatN, toSpot), 0.0), 4.0) * smoothstep(-0.65, 0.65, p.y);

  // Deep shadow inside felt grooves + warm brushed highlight along rounded wood/obsidian slat ridges
  col *= mix(0.46, 1.02, slatMask);
  col += mix(sec, acc, 0.52) * deckSlatLit * slatMask * (0.095 + u_bass * 0.10 + u_beat * 0.085);
  col += mix(vec3(1.02, 0.97, 0.90), acc, 0.30) * spotSlatLit * slatMask * (0.055 + u_treble * 0.040);

  // 4. Sculpted Turntable Aura Pool + Whisper-Fine Optical Concentric Soundwave Ripples
  float pool = exp(-r * r * (2.35 - subThump * 0.65 - beatKick * 0.45));
  col += mix(sec, acc, 0.48) * pool * (0.22 + u_bloom * 0.16 + beatKick * 0.30);

  // Razor-delicate optical concentric acoustic ripples with beat-reactive prism surge!
  float dispR = 0.0046 * (0.55 + subThump * 0.95 + beatKick * 1.15);
  float ringR = pow(max(0.0, sin((r - dispR) * 28.0 - u_time * 2.65 - rhythmPhase * 1.45 - sp * 2.1)), 22.0);
  float ringG = pow(max(0.0, sin( r          * 28.0 - u_time * 2.65 - rhythmPhase * 1.45 - sp * 2.1)), 22.0);
  float ringB = pow(max(0.0, sin((r + dispR) * 28.0 - u_time * 2.65 - rhythmPhase * 1.45 - sp * 2.1)), 22.0);
  vec3 prismRing = vec3(ringR, ringG, ringB) * mix(acc, vec3(1.14, 1.10, 1.04), 0.46);
  col += prismRing * rippleEnv * (0.18 + subThump * 0.38 + sp * 0.34 + beatKick * 0.42 + snareSnap * 0.22);

  // Delicate acoustic caustics shimmering softly around the platter's outer perimeter
  float deckCaust = opticalCaustics(dv * 3.4 + vec2(t * 0.15, -t * 0.12), u_time * 0.45);
  col += mix(sec, acc, 0.58) * deckCaust * rippleEnv * (0.06 + u_bloom * 0.08 + u_treble * 0.06);

  // 5. Architectural Gallery Spotlight Shaft + Subtle Dust Haze
  vec2 beamP = p - vec2(vinylCenter.x - 0.16, 0.72);
  float beamAng = atan(beamP.x, -beamP.y) + mOff.x * 0.14;
  float shaftCore = exp(-beamAng * beamAng * 12.0);
  float shaftWide = exp(-beamAng * beamAng * 3.8) * 0.35;
  float shaftY = smoothstep(-0.65, 0.62, p.y);
  col += mix(acc, vec3(1.06, 1.02, 0.95), 0.56) * (shaftCore + shaftWide) * shaftY * (0.095 + u_treble * 0.065);

  // 6. Calm Velvet Right-Stage Reading Pocket so lyrics/placard shine with museum contrast
  float rightPocket = (1.0 - u_centerMix) * exp(-pow((uv.x - 0.72) * 1.95, 2.0)) * exp(-pow((uv.y - 0.52) * 1.65, 2.0));
  col *= mix(1.0, 0.66, rightPocket);

  // 7. Anodized Dark-Mirror Audio Console Shelf Reflection Horizon
  float floorSpec = sampleVinylSpecSoft(uv.x);
  float floorY = 0.150 + floorSpec * 0.045;
  float dFloor = uv.y - floorY;
  float edgeFade = smoothstep(0.0, 0.12, uv.x) * smoothstep(1.0, 0.88, uv.x);
  float floorDisp = 0.0016 * (0.5 + floorSpec + u_beat * 0.4);
  vec3 floorCore = vec3(
    exp(-pow((dFloor - floorDisp) / 0.0022, 2.0)),
    exp(-pow( dFloor              / 0.0020, 2.0)),
    exp(-pow((dFloor + floorDisp) / 0.0022, 2.0))
  );
  float floorMist = exp(-pow(dFloor / 0.024, 2.0)) * 0.22;
  // Soft console reflection directly beneath the turntable
  float deckReflect = exp(-pow((p.x - vinylCenter.x) * 3.0, 2.0)) * exp(-pow((uv.y - 0.12) * 10.0, 2.0));
  col += (floorCore * mix(acc, vec3(1.14, 1.10, 1.06), 0.38) * 0.65 + mix(sec, acc, 0.52) * floorMist) * edgeFade * (0.28 + floorSpec * 0.55 + u_bass * 0.22);
  col += mix(sec, acc, 0.55) * deckReflect * (0.14 + u_bass * 0.14 + u_beat * 0.12);

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// SPACE 3: ACOUSTIC NEBULA 4.0 — Full-Bleed Fluid Cover × Refractive Prism-Silk Ocean
// ============================================================================
export const ACOUSTIC_NEBULA_FRAG = `${SHARED_GLSL_HEADER}

// Silky panoramic spectrum-history sampler (stays musically alive edge-to-edge, never clamps flat)
float sampleOceanWave(float x, float age, float t) {
  float cx = clamp(x, 0.0, 1.0);
  float sym = abs(cx * 2.0 - 1.0);
  // Curved mapping keeps active bass/mid/treble energy distributed across full width
  float tx = clamp(pow(max(sym, 0.0001), 0.84) * 0.72 + 0.02, 0.02, 0.78);
  float ty = clamp(age, 0.01, 0.99);
  float hMain = texture(u_historyTex, vec2(tx, ty)).r;
  // Subtle asymmetric cross-band weave so left and right wings breathe organically
  float asymTx = clamp(fract(cx * 0.76 + 0.12) * 0.62 + 0.04, 0.02, 0.78);
  float hAsym = texture(u_historyTex, vec2(asymTx, ty)).r;

  float swellA = 0.5 + 0.5 * sin(cx * 5.2 - t * 0.82 + age * 4.5 + u_seed * 2.1);
  float swellB = 0.5 + 0.5 * cos(cx * 8.4 + t * 0.58 - age * 6.0 + u_seed * 1.3);
  float liquidSwell = (swellA * 0.64 + swellB * 0.36) * (0.12 + u_bass * 0.10);
  return mix(hMain, hAsym, 0.24) * 0.94 + liquidSwell;
}

// Smooth instantaneous live spectrum sampler for foreground hero harmonic silk ribbons
float sampleLiveSilk(float x) {
  float cx = clamp(x, 0.0, 1.0);
  float sym = abs(cx * 2.0 - 1.0);
  float pos = clamp(pow(max(sym, 0.0001), 0.86) * 0.74 + 0.02, 0.02, 0.78);
  float idx = pos * 63.0;
  int i0 = int(floor(idx));
  int im1 = max(i0 - 1, 0);
  int ip1 = min(i0 + 1, 63);
  int ip2 = min(i0 + 2, 63);
  float f = fract(idx);
  float c0 = mix(u_spectrum[i0], u_spectrum[ip1], f);
  float cL = mix(u_spectrum[im1], u_spectrum[i0], f);
  float cR = mix(u_spectrum[ip1], u_spectrum[ip2], f);
  return cL * 0.24 + c0 * 0.52 + cR * 0.24;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 mOff = u_mouse - 0.5;
  float t = u_time;

  vec3 pri = governColor(u_primary, 0.18);
  vec3 sec = governColor(u_secondary, 0.46);
  vec3 acc = governColor(u_accent, 0.76);

  // 1. Continuous Optical Wave-Slope Field (refracts the full-bleed cover boldly on kicks!)
  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float oceanField = smoothstep(0.84, 0.08, uv.y);
  float contDepth = clamp((0.68 - uv.y) / 0.68, 0.0, 1.0);
  float contAge = pow(max(contDepth, 0.0001), 0.86) * 0.90;
  float cWL = sampleOceanWave(uv.x - 0.028, contAge, t);
  float cWR = sampleOceanWave(uv.x + 0.028, contAge, t);
  float cWPrev = sampleOceanWave(uv.x, max(0.01, contAge - 0.055), t);
  vec2 waveGrad = vec2(cWR - cWL, (cWL + cWR) * 0.5 - cWPrev);
  vec2 capillary = vec2(
    sin(uv.y * 8.5 - t * 0.95 + uv.x * 3.0),
    cos(uv.x * 7.2 + t * 0.75 - uv.y * 2.6)
  ) * 0.0055;
  vec2 refractVec = (waveGrad * (0.062 + subThump * 0.055 + beatKick * 0.065) + capillary) * oceanField;

  // 2. Seamless Full-Viewport Unified Fluid Album Cover Backdrop (ZERO split black bottom!)
  vec2 skyP = p + mOff * vec2(0.14, 0.08);
  vec2 flowWarp = vec2(
    fbm(skyP * 1.15 + vec2(t * 0.085, -t * 0.068)),
    fbm(skyP * 1.15 + vec2(-t * 0.075, t * 0.095) + vec2(3.7, 1.9))
  ) - 0.5;

  vec3 col;
  vec3 localCoverTint;

  if (u_hasCover > 0.5) {
    // Aspect-preserving full-bleed cover framing ("object-fit: cover") with subtle breathing drift
    vec2 coverScale = aspect >= 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
    vec2 drift = vec2(sin(t * 0.13) * 0.016, cos(t * 0.10) * 0.013) - mOff * 0.030;
    vec2 baseCoverUv = (uv - 0.5) * coverScale * 0.88 + 0.5 + drift;
    vec2 covUv = baseCoverUv + flowWarp * 0.052 + refractVec;

    // Silky 4-tap optical soft-focus + wave-slope chromatic refraction split (100% WebGL2 safe)
    float blurR = 0.016 + 0.010 * smoothstep(0.0, 0.62, abs(uv.y - 0.52));
    float chromaSplit = clamp(length(refractVec) * 0.42, 0.0, 0.024);
    vec3 s0 = sampleCoverFast(covUv + vec2( blurR + chromaSplit,  blurR * 0.62));
    vec3 s1 = sampleCoverFast(covUv + vec2(-blurR,                blurR * 0.82));
    vec3 s2 = sampleCoverFast(covUv + vec2( blurR * 0.72,        -blurR));
    vec3 s3 = sampleCoverFast(covUv + vec2(-blurR - chromaSplit, -blurR * 0.68));
    vec3 softCover = (s0 + s1 + s2 + s3) * 0.25;

    float chromaMix = clamp(chromaSplit * 26.0, 0.0, 0.62);
    vec3 refractedCover = vec3(
      mix(softCover.r, s0.r, chromaMix),
      softCover.g,
      mix(softCover.b, s3.b, chromaMix)
    );

    // Fuse with swirling liquid cover mesh for painterly full-screen continuity
    vec3 fluidMesh = sampleFluidCoverMesh(uv * 0.84 + 0.08 + flowWarp * 0.055 + refractVec * 0.50, t * 0.22);
    vec3 unifiedCover = mix(refractedCover, fluidMesh, 0.32);

    vec3 richCover = governColor(boostVibrance(unifiedCover, 1.34), 0.46);
    localCoverTint = governColor(boostVibrance(unifiedCover, 1.54), 0.80);

    vec3 deepGround = mix(vec3(0.016, 0.018, 0.030), pri * 0.76, 0.72);
    col = mix(deepGround, richCover, 0.88) * (0.84 + u_bloom * 0.10);
  } else {
    float neb = fbm(skyP * 1.45 + flowWarp * 1.65);
    col = mix(vec3(0.014, 0.017, 0.030), pri * 0.82, 0.82);
    col = mix(col, sec * 0.80, smoothstep(0.20, 0.88, neb + u_bloom * 0.14) * 0.64);
    col += acc * smoothstep(0.54, 0.96, length(flowWarp + 0.5) * 0.76 + u_treble * 0.20) * (0.16 + u_bloom * 0.14);
    localCoverTint = mix(sec, acc, 0.52);
  }

  // Gentle invisible-edge velvet reading pocket around the 44%-from-top Optical Poetry lyric center (uv.y ≈ 0.56)
  float lyricPocket = exp(-pow((uv.x - 0.5) * 1.52, 2.0)) * exp(-pow((uv.y - 0.56) * 2.15, 2.0));
  col *= mix(1.0, 0.68, lyricPocket);

  // Subtle refractive liquid-light caustics dancing gently across the cover surface
  float caust = opticalCaustics(p * vec2(1.42, 2.05) + vec2(mOff.x * 0.22, -t * 0.11) + refractVec * 3.8, t * 0.52);
  vec3 caustTint = mix(localCoverTint, mix(sec, acc, 0.52), 0.44);
  col += caustTint * caust * oceanField * (0.045 + u_bass * 0.072 + u_bloom * 0.055 + u_beat * 0.055);

  // 3. 9-Layer Volumetric Braided Glass-Silk Acoustic Ocean (NO black bottom, pure translucent silk depth!)
  vec3 keyLight = normalize(vec3(mOff.x * 1.45 + sin(t * 0.34) * 0.38, 0.74, 0.60));
  float dxCenter = uv.x - 0.5;
  float sideFade = smoothstep(0.0, 0.065, uv.x) * smoothstep(1.0, 0.935, uv.x);
  // Softly calm glare right behind the center active lyric line while keeping sweeping wings vivid
  float lyricQuiet = 1.0 - 0.30 * exp(-pow(dxCenter * 2.10, 2.0)) * exp(-pow((uv.y - 0.54) * 5.0, 2.0));

  vec3 waveLightAccum = vec3(0.0);

  for (int i = 0; i < 9; i++) {
    float fi = float(i) / 8.0;
    float depth = pow(max(fi, 0.0001), 1.24);
    float dirSign = (mod(float(i), 2.0) < 0.5) ? 1.0 : -1.0;

    // Sweeping panoramic amphitheater curve with alternating braided currents (never monotonous parallel bars!)
    float baseY = mix(0.55 + mOff.y * 0.035, 0.065, depth);
    float arcLift = pow(abs(dxCenter) * 2.0, 2.0) * mix(0.032, 0.115, depth);
    float braidWave = sin(uv.x * (3.4 + fi * 3.2) + dirSign * t * (0.62 + fi * 0.28) - fi * 2.5 + u_seed) * (0.015 + 0.014 * depth)
                    + cos(uv.x * (6.2 + fi * 2.4) - dirSign * t * 0.48 + fi * 3.4) * (0.007 + 0.008 * depth);

    float wx = 0.5 + (dxCenter - mOff.x * 0.12 * (0.28 + depth)) * mix(1.04, 0.78, depth);
    float histAge = pow(max(fi, 0.0001), 0.86) * 0.88;

    // 2-tap silky sample gives both smooth wave amplitude AND analytical slope!
    float eL = sampleOceanWave(wx - 0.024, histAge, t);
    float eR = sampleOceanWave(wx + 0.024, histAge, t);
    float spHist = (eL + eR) * 0.5;
    float slope = (eR - eL) * 22.0;

    float amp = mix(0.058, 0.215, depth) * (0.78 + subThump * 0.62 + beatKick * 0.52);
    float ridgeY = baseY + arcLift + braidWave + spHist * amp;
    float dy = uv.y - ridgeY;

    // Seamless mist fade-in at far horizon + sculptural presence through mid & foreground
    float depthFade = smoothstep(0.0, 0.26, fi) * mix(0.45, 1.16, depth);
    float energy = 0.38 + spHist * 0.84 + u_bloom * 0.18;

    // Harmonious cover-born + palette + thin-film prism iridescence
    vec3 palCol = mix(sec, acc, clamp(spHist * 0.82 + fi * 0.36, 0.0, 1.0));
    vec3 baseTint = mix(palCol, localCoverTint, u_hasCover > 0.5 ? 0.58 : 0.0);
    vec3 irid = 0.52 + 0.48 * cos(vec3(0.0, 2.094, 4.188) + fi * 3.3 + uv.x * 2.9 + slope * 1.6 - t * 0.48);
    float iridAmt = clamp(0.18 + abs(slope) * 0.18 + u_treble * 0.16 + u_beat * 0.12, 0.0, 0.46);
    vec3 ribbonCol = governColor(mix(baseTint, irid, iridAmt), 0.84);

    // (a) Volumetric Translucent Silk-Organza Curtain beneath crest (100% see-through to full cover!)
    float belowDist = max(0.0, -dy);
    float veilDepth = mix(0.040, 0.095, depth);
    float silkRipple = 0.78 + 0.22 * sin(belowDist * 88.0 - t * 2.1 + uv.x * 7.5 + fi * 4.0);
    float veilMask = exp(-belowDist / veilDepth) * smoothstep(0.004, -0.006, dy);
    // Feather-light tinted glass depth cushion so overlapping ribbons have tactile 3D parallax without darkening cover
    col *= 1.0 - veilMask * mix(0.04, 0.12, depth) * depthFade * sideFade;
    waveLightAccum += ribbonCol * veilMask * silkRipple * depthFade * sideFade * (0.075 + spHist * 0.145) * lyricQuiet;

    // (b) Subtle upper glass-meniscus lip sheen right above crest
    float aboveSheen = exp(-max(0.0, dy) / (0.009 + 0.007 * depth)) * smoothstep(-0.002, 0.004, dy);
    waveLightAccum += mix(ribbonCol, vec3(1.05), 0.25) * aboveSheen * depthFade * sideFade * (0.045 + spHist * 0.065) * lyricQuiet;

    // (c) Physical RGB prismatic dispersion glass rim along the luminous crest
    float thick = mix(0.0020, 0.0038, depth) * (0.85 + spHist * 0.46);
    float disp = mix(0.0006, 0.0028, depth) * (0.58 + spHist * 0.85 + u_beat * 0.45);
    float coreR = exp(-pow((dy - disp) / thick, 2.0));
    float coreG = exp(-pow( dy         / thick, 2.0));
    float coreB = exp(-pow((dy + disp) / thick, 2.0));
    vec3 dispCore = vec3(coreR, coreG, coreB);

    float haloW = thick * mix(6.0, 7.6, depth);
    float halo = exp(-pow(dy / haloW, 2.0));

    // (d) Dynamic directional liquid-glass specular glint driven by wave slope & cursor light
    vec3 wNorm = normalize(vec3(-slope * 0.64, 1.0, 0.46));
    float spec = pow(max(dot(wNorm, keyLight), 0.0), 9.0) * smoothstep(0.06, 0.58, spHist + abs(slope) * 0.28);
    vec3 specCol = mix(ribbonCol, vec3(1.18, 1.15, 1.12), 0.62);

    vec3 crestLight = (dispCore * mix(ribbonCol, vec3(1.10, 1.08, 1.05), 0.24) * 0.52
                     + ribbonCol * halo * 0.22
                     + specCol * coreG * spec * 0.72) * depthFade * sideFade * energy * lyricQuiet;
    waveLightAccum += crestLight;
  }

  // 4. Tri-Braided Live Harmonic Silk-Glass Currents + Prismatic Crossing Caustics
  float liveL = sampleLiveSilk(uv.x - 0.022);
  float liveR = sampleLiveSilk(uv.x + 0.022);
  float liveE = (liveL + liveR) * 0.5;
  float liveSlope = (liveR - liveL) * 24.0;
  float liveArc = pow(abs(dxCenter) * 2.0, 2.0) * 0.088;

  // Current 1: Sculptural primary liquid-prism tide surging boldly on kicks!
  float heroY1 = 0.255 + liveArc
               + sin(uv.x * 4.8 - t * 1.15 + u_seed) * (0.026 + subThump * 0.032 + beatKick * 0.024)
               + cos(uv.x * 2.6 + t * 0.65) * 0.014
               + liveE * (0.115 + subThump * 0.075 + beatKick * 0.068);
  float dH1 = uv.y - heroY1;
  float dispH1 = 0.0032 * (0.65 + liveE + beatKick * 1.05);
  vec3 heroCore1 = vec3(
    exp(-pow((dH1 - dispH1) / 0.0038, 2.0)),
    exp(-pow( dH1           / 0.0035, 2.0)),
    exp(-pow((dH1 + dispH1) / 0.0038, 2.0))
  );
  float heroHalo1 = exp(-pow(dH1 / 0.036, 2.0));
  float heroSilk1 = 0.76 + 0.24 * sin(max(0.0, -dH1) * 76.0 - t * 2.6 + uv.x * 6.0);
  float heroVeil1 = exp(-max(0.0, -dH1) / 0.095) * smoothstep(0.005, -0.008, dH1) * heroSilk1;
  vec3 heroIrid1 = 0.54 + 0.46 * cos(vec3(0.0, 2.094, 4.188) + uv.x * 3.5 + liveSlope * 1.5 - t * 0.85);
  vec3 heroTint1 = governColor(mix(mix(acc, localCoverTint, u_hasCover > 0.5 ? 0.54 : 0.0), heroIrid1, 0.36), 0.90);

  waveLightAccum += (heroCore1 * mix(heroTint1, vec3(1.16, 1.14, 1.10), 0.30) * 0.70
                   + heroTint1 * heroHalo1 * 0.26
                   + heroTint1 * heroVeil1 * (0.15 + liveE * 0.20)) * sideFade * (0.50 + liveE * 0.72 + u_beat * 0.26);

  // Current 2: Braided counter-phase harmonic silk sheet weaving across Current 1
  float heroY2 = 0.295 + liveArc * 0.88
               + sin(uv.x * 5.6 + t * 1.32 - u_seed * 1.4 + 1.8) * (0.030 + u_mid * 0.022)
               - cos(uv.x * 3.1 - t * 0.78) * 0.015
               + liveE * (0.082 + u_mid * 0.052 + u_treble * 0.030);
  float dH2 = uv.y - heroY2;
  float dispH2 = 0.0026 * (0.60 + u_mid + liveE * 0.75);
  vec3 heroCore2 = vec3(
    exp(-pow((dH2 - dispH2) / 0.0030, 2.0)),
    exp(-pow( dH2           / 0.0028, 2.0)),
    exp(-pow((dH2 + dispH2) / 0.0030, 2.0))
  );
  float heroHalo2 = exp(-pow(dH2 / 0.028, 2.0));
  float heroVeil2 = exp(-max(0.0, -dH2) / 0.072) * smoothstep(0.004, -0.007, dH2);
  vec3 heroTint2 = governColor(mix(mix(sec, localCoverTint, u_hasCover > 0.5 ? 0.48 : 0.0), heroIrid1.brg, 0.42), 0.88);

  waveLightAccum += (heroCore2 * mix(heroTint2, vec3(1.18, 1.15, 1.12), 0.34) * 0.62
                   + heroTint2 * heroHalo2 * 0.20
                   + heroTint2 * heroVeil2 * (0.11 + liveE * 0.15)) * sideFade * lyricQuiet * (0.44 + liveE * 0.68 + u_mid * 0.28);

  // Current 3: Delicate gossamer treble prism filament sparkling high along the braid
  float heroY3 = 0.355 + liveArc * 0.72
               + cos(uv.x * 8.2 - t * 1.65 + u_seed * 2.2) * (0.018 + u_treble * 0.018)
               + liveE * (0.064 + u_treble * 0.048);
  float dH3 = uv.y - heroY3;
  float dispH3 = 0.0018 * (0.55 + u_treble + liveE * 0.6);
  vec3 heroCore3 = vec3(
    exp(-pow((dH3 - dispH3) / 0.0019, 2.0)),
    exp(-pow( dH3           / 0.0018, 2.0)),
    exp(-pow((dH3 + dispH3) / 0.0019, 2.0))
  );
  vec3 heroTint3 = governColor(mix(acc, heroIrid1.gbr, 0.46), 0.90);
  waveLightAccum += heroCore3 * mix(heroTint3, vec3(1.18, 1.16, 1.12), 0.45) * 0.48 * sideFade * lyricQuiet * (0.36 + liveE * 0.60 + u_treble * 0.42);

  // Luminous Prismatic Interference Pearl Glow flaring vividly on kicks & snares wherever Current 1 & Current 2 cross!
  float crossGap = abs(heroY1 - heroY2);
  float crossMidY = (heroY1 + heroY2) * 0.5;
  float crossGlow = exp(-pow(crossGap / 0.022, 2.0)) * exp(-pow((uv.y - crossMidY) / 0.038, 2.0));
  waveLightAccum += mix(heroTint1 + heroTint2, vec3(1.22, 1.18, 1.14), 0.45) * 0.34 * crossGlow * sideFade * (0.45 + liveE * 0.85 + beatKick * 0.68 + snareSnap * 0.58);

  // Soft shoulder roll-off on accumulated wave light so overlapping peaks stay pearlescent & never clip
  waveLightAccum = waveLightAccum / (1.0 + waveLightAccum * 0.40);
  col += waveLightAccum;

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// SPACE 4: KINETIC MONOLITH 5.5 — Bold Beat-Kinetic Architectural Fluted Crystal Wall
//          Per-Flute Optical Equalizer Lensing × Rising Glass Light Columns × Skylight Whip
// ============================================================================
export const KINETIC_MONOLITH_FRAG = `${SHARED_GLSL_HEADER}

float sampleFluteSpec(float x) {
  return sampleSpec(x - 0.016) * 0.22 + sampleSpec(x) * 0.56 + sampleSpec(x + 0.016) * 0.22;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 mOff = u_mouse - 0.5;
  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float rhythmPhase = u_rhythm.w;
  float t = u_time * 0.24 + u_seed * 5.0;

  vec3 pri = governColor(u_primary, 0.18);
  vec3 sec = governColor(u_secondary, 0.46);
  vec3 acc = governColor(u_accent, 0.78);

  // Architectural curved glass wall flute coordinates (subtle breathing sway on heavy bass!)
  float ribCount = clamp(floor(u_res.x / 30.0), 26.0, 52.0);
  float curvedX = uv.x + sin((uv.x - 0.5) * PI) * (0.016 + beatKick * 0.014);
  float ribCoord = curvedX * ribCount + mOff.x * 0.72 + sin(rhythmPhase * 0.85) * 0.22 * subThump;
  float ribId = floor(ribCoord);
  float ribLocal = fract(ribCoord) * 2.0 - 1.0; // -1..+1 across each vertical crystal glass cylinder

  // True 3D cylindrical glass rod normal & physical Fresnel
  float nx = ribLocal * 0.88;
  float nz = sqrt(max(1.0 - nx * nx, 0.14));
  vec3 ribN = normalize(vec3(nx, 0.0, nz));
  float ribFresnel = 0.05 + 0.95 * pow(1.0 - nz, 3.2);
  float cylSlope = ribLocal / max(nz, 0.22);

  float ribU = (ribId + 0.5) / ribCount;
  float distFromCenter = abs(ribU - 0.5) * 2.0; // 0 at center -> 1 at outer flanks
  // Symmetric spectrum distribution: punchy bass in center/flanks, crisp highs shimmering outward!
  float specAtRib = sampleFluteSpec(ribU);
  float ribEnergy = clamp(specAtRib * 1.15 + beatKick * (0.38 - distFromCenter * 0.14) + snareSnap * distFromCenter * 0.28, 0.0, 1.35);

  // Center-to-edge traveling optical bass shockwave cascading sequentially across the 36 glass flutes!
  float shockFront = (1.0 - clamp(beatKick, 0.0, 1.0)) * 1.15;
  float fluteShock = exp(-pow((distFromCenter - shockFront) * 5.2, 2.0)) * smoothstep(0.05, 0.30, beatKick);
  float cascade = 0.5 + 0.5 * sin(ribU * 11.0 - u_time * 1.65 - rhythmPhase * 1.45 + u_seed * 2.0);
  float flutePulse = ribEnergy * 0.82 + cascade * (0.14 + subThump * 0.24) + fluteShock * 0.65;

  // Aspect-preserving full-bleed cover UV with BOLD subwoofer zoom-thump & per-flute vertical kinetic bounce!
  vec2 coverScale = aspect >= 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
  float coverZoom = 0.90 - beatKick * 0.062 - subThump * 0.032;
  vec2 baseCovUv = (uv - 0.5) * coverScale * coverZoom + 0.5 - mOff * 0.022;

  // Bold cylindrical lens refraction + vertical kinetic lift per glass rod so cover art visibly dances behind the glass!
  float refractScale = 0.022 + subThump * 0.044 + specAtRib * 0.072 + beatKick * 0.042 + fluteShock * 0.032;
  float verticalKick = (specAtRib - 0.14) * (0.088 + beatKick * 0.072) * (mod(ribId, 2.0) < 0.5 ? 1.0 : -0.75);
  float chroma = (0.007 + u_mid * 0.014 + beatKick * 0.030 + snareSnap * 0.022 + fluteShock * 0.018) * (0.62 + ribFresnel * 1.38);

  vec3 refractedMesh;
  if (u_hasCover > 0.5) {
    vec2 gOff = vec2(cylSlope * refractScale, verticalKick + sin(ribU * 6.0 + t) * 0.006);
    vec2 rOff = vec2(cylSlope * (refractScale + chroma), verticalKick - cylSlope * 0.008);
    vec2 bOff = vec2(cylSlope * (refractScale - chroma), verticalKick + cylSlope * 0.008);

    vec3 fluidG = sampleFluidCoverMesh(uv + gOff * 0.85, t + rhythmPhase * 0.16);
    vec3 covR = sampleCoverFast(baseCovUv + rOff);
    vec3 covG = sampleCoverFast(baseCovUv + gOff);
    vec3 covB = sampleCoverFast(baseCovUv + bOff);
    vec3 dispersedCov = governColor(boostVibrance(vec3(covR.r, covG.g, covB.b), 1.42), 0.60);
    refractedMesh = mix(fluidG, dispersedCov, 0.66);
  } else {
    vec2 warpR = uv + vec2(cylSlope * (refractScale + chroma), verticalKick * 0.7);
    vec2 warpG = uv + vec2(cylSlope *  refractScale,          verticalKick * 0.7);
    vec2 warpB = uv + vec2(cylSlope * (refractScale - chroma), verticalKick * 0.7);
    float mR = fbm(warpR * 2.2 + vec2(t * 0.14 + rhythmPhase * 0.12, -t * 0.10));
    float mG = fbm(warpG * 2.2 + vec2(t * 0.14 + rhythmPhase * 0.12, -t * 0.10));
    float mB = fbm(warpB * 2.2 + vec2(t * 0.14 + rhythmPhase * 0.12, -t * 0.10));
    vec3 cR = mix(pri * 1.2, mix(sec, acc, mR), smoothstep(0.18, 0.86, mR));
    vec3 cG = mix(pri * 1.2, mix(sec, acc, mG), smoothstep(0.18, 0.86, mG));
    vec3 cB = mix(pri * 1.2, mix(sec, acc, mB), smoothstep(0.18, 0.86, mB));
    refractedMesh = governColor(vec3(cR.r, cG.g, cB.b), 0.54);
  }

  vec3 galleryGround = mix(vec3(0.014, 0.016, 0.026), mix(pri * 0.88, sec * 0.58, 0.35), 0.82);
  vec3 col = mix(galleryGround, refractedMesh, 0.86) * (0.66 + u_bloom * 0.14 + beatKick * 0.12);

  // Rhythmic sweeping diagonal architectural skylight beam (whips & flares across glass flutes on kicks!)
  float skyShift = mOff.x * 0.24 + sin(rhythmPhase * 0.55) * 0.28 + beatKick * 0.18;
  vec2 beamRot = rot2(-0.52 + beatKick * 0.08) * (p - vec2(skyShift, 0.12));
  float skylight = exp(-beamRot.x * beamRot.x * (2.4 - beatKick * 0.5)) * smoothstep(-0.62, 0.68, uv.y);
  float skylightSharp = exp(-beamRot.x * beamRot.x * 10.5) * smoothstep(-0.35, 0.72, uv.y);

  // Dual-sided 3D cylindrical bevel speculars
  vec3 keyDir = normalize(vec3(mOff.x * 1.35 + 0.52 + sin(rhythmPhase * 0.9) * 0.24, 0.45, 0.72));
  vec3 fillDir = normalize(vec3(-0.72, -0.20, 0.66));
  float keySpec = pow(max(dot(ribN, keyDir), 0.0), 20.0);
  float fillSpec = pow(max(dot(ribN, fillDir), 0.0), 16.0);
  float cleftShadow = pow(abs(ribLocal), 6.5);
  vec3 flutePrism = 0.52 + 0.48 * cos(vec3(0.0, 2.094, 4.188) + ribLocal * 2.6 + ribU * 4.2 - u_time * 0.42 - rhythmPhase * 0.55);

  // Kinetic Translucent Light-Organ Columns rising inside every glass cylinder with real-time audio!
  // Strongest across sweeping left/right glass wings while staying refined near center lyric reading zone!
  float colHalfH = 0.08 + clamp(specAtRib * 0.46 + beatKick * 0.22 + fluteShock * 0.14, 0.0, 0.56);
  float colBody = exp(-pow(max(0.0, abs(uv.y - 0.48) - colHalfH * 0.45) / max(colHalfH * 0.75, 0.05), 2.0));
  float rodCore = pow(1.0 - abs(ribLocal), 2.2);
  float wingBoost = mix(0.42, 1.15, smoothstep(0.18, 0.68, distFromCenter));
  vec3 organTint = mix(mix(sec, acc, clamp(specAtRib * 0.9 + 0.2, 0.0, 1.0)), flutePrism, 0.28 + snareSnap * 0.24);
  col += organTint * colBody * rodCore * wingBoost * (0.14 + specAtRib * 0.42 + beatKick * 0.28 + fluteShock * 0.34);

  // Razor vertical specular ridge glints flashing dynamically with skylight, shockwave, and snares!
  vec3 ridgeLight = mix(acc, vec3(1.18, 1.15, 1.10), 0.52);
  col += ridgeLight * keySpec * (0.12 + skylight * 0.32 + skylightSharp * 0.28 + flutePulse * 0.36 + snareSnap * 0.30);
  col += mix(sec, vec3(0.68, 0.90, 1.0), 0.48) * fillSpec * (0.055 + specAtRib * 0.16 + beatKick * 0.14);
  col += flutePrism * ribFresnel * (0.06 + specAtRib * 0.22 + beatKick * 0.26 + fluteShock * 0.30) * (0.50 + skylight * 0.50);
  col += mix(sec, acc, 0.52) * skylight * (0.08 + beatKick * 0.18);

  // Tactile optical glass groove contrast
  col *= mix(1.0, 0.56, cleftShadow * 0.74);

  // Seamless velvet center reading pocket so giant Optical Poetry 4.0 lyrics stay razor-crisp amidst bold motion!
  float centerScrim = exp(-pow((uv.x - 0.5) * 1.55, 2.0)) * exp(-pow((uv.y - 0.52) * 1.48, 2.0));
  col *= mix(1.0, 0.48, centerScrim * 0.80);

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// LIGHTWEIGHT 3-PASS SELECTIVE BLOOM POST-PROCESSING (4x Faster, Zero Flashbang!)
// ============================================================================

/** Pass 2: Fast 4-tap downsample + strict bright-only extract (zero full-res streak loops) */
export const POST_BLOOM_EXTRACT_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_sceneTex;
uniform vec2 u_texelSize;
uniform float u_threshold;

void main() {
  vec3 c = texture(u_sceneTex, v_uv + u_texelSize * vec2(-0.5, -0.5)).rgb
         + texture(u_sceneTex, v_uv + u_texelSize * vec2( 0.5, -0.5)).rgb
         + texture(u_sceneTex, v_uv + u_texelSize * vec2(-0.5,  0.5)).rgb
         + texture(u_sceneTex, v_uv + u_texelSize * vec2( 0.5,  0.5)).rgb;
  c *= 0.25;

  float br = max(c.r, max(c.g, c.b));
  float knee = 0.14;
  float soft = clamp(br - u_threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee);
  float contrib = max(soft, br - u_threshold) / max(br, 0.0001);
  outColor = vec4(c * contrib, 1.0);
}
`;

/** Pass 3: Fast 5-tap bilinear-optimized separable Gaussian blur */
export const POST_BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_inputTex;
uniform vec2 u_dir;

void main() {
  vec3 sum = texture(u_inputTex, v_uv).rgb * 0.227027;
  sum += texture(u_inputTex, clamp(v_uv + u_dir * 1.384615, 0.002, 0.998)).rgb * 0.316216;
  sum += texture(u_inputTex, clamp(v_uv - u_dir * 1.384615, 0.002, 0.998)).rgb * 0.316216;
  sum += texture(u_inputTex, clamp(v_uv + u_dir * 3.230769, 0.002, 0.998)).rgb * 0.070270;
  sum += texture(u_inputTex, clamp(v_uv - u_dir * 3.230769, 0.002, 0.998)).rgb * 0.070270;
  outColor = vec4(sum, 1.0);
}
`;

/** Pass 4: Cinema Composite — Scene + Anamorphic Selective Bloom + ACES + Anti-Banding Filmic Dither */
export const POST_COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_sceneTex;
uniform sampler2D u_bloomTex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_beat;
uniform float u_bloomStrength;
uniform float u_transition;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Subtle subwoofer cinema lens breath zoom + bold beat-reactive optical lens chromatic edge kiss!
  float beatP = clamp(u_beat, 0.0, 1.2);
  vec2 fromCenter = uv - 0.5;
  vec2 breathUv = 0.5 + fromCenter * (1.0 - beatP * 0.014);
  float caAmt = (0.0012 + beatP * 0.0038 + u_transition * 0.0044) * dot(fromCenter, fromCenter);
  float r = texture(u_sceneTex, clamp(breathUv + fromCenter * caAmt, 0.001, 0.999)).r;
  float g = texture(u_sceneTex, clamp(breathUv, 0.001, 0.999)).g;
  float b = texture(u_sceneTex, clamp(breathUv - fromCenter * caAmt, 0.001, 0.999)).b;
  // Unpack gentle 0.85 scene scaling back to crisp linear contrast
  vec3 scene = vec3(r, g, b) * 1.15;

  // Hard-governed selective bloom + ultra-subtle horizontal anamorphic Leica/cinema streak on bright peaks!
  vec3 bloomCenter = texture(u_bloomTex, clamp(breathUv, 0.002, 0.998)).rgb;
  vec3 bloomStreak = (
    texture(u_bloomTex, clamp(breathUv + vec2(0.016 + beatP * 0.008, 0.0), 0.002, 0.998)).rgb +
    texture(u_bloomTex, clamp(breathUv - vec2(0.016 + beatP * 0.008, 0.0), 0.002, 0.998)).rgb
  ) * 0.5;
  // Delicate cool-to-warm anamorphic flare tint strictly on the sharpest specular glints
  vec3 anamorphic = bloomStreak * vec3(0.92, 0.98, 1.12) * (0.24 + beatP * 0.14);
  vec3 bloom = min(bloomCenter + anamorphic, vec3(0.50));
  vec3 col = scene + bloom * u_bloomStrength;

  // Filmic ACES Tone Mapping
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = clamp(col, 0.0, 1.0);

  // Refined deep gallery vignette
  float vig = smoothstep(1.64, 0.28, length(p));
  col *= mix(0.58, 1.0, vig);

  // Triangular-PDF filmic micro-dither completely eliminates 8-bit darkroom gradient banding
  float tShift = fract(u_time) * 29.0;
  float dither = (hash12(gl_FragCoord.xy + tShift) + hash12(gl_FragCoord.xy + tShift + 17.3) - 1.0) * 0.0085;
  outColor = vec4(max(col + dither, 0.0), 1.0);
}
`;

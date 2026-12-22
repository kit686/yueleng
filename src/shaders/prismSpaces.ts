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
uniform vec4 u_director;       // x = sectionLift (verse->chorus aperture), y = airShimmer, z = grooveFlow, w = warmth
uniform vec4 u_playState;      // x = playSmooth (0..1), y = vinylAngle, z = progress (0..1), w = spinVel (0..1)
uniform float u_seed;
uniform vec2 u_mouse;        // Normalized 0..1 smoothed cursor
uniform float u_centerMix;   // 0.0 = editorial side-stage, 1.0 = centered zen/empty hero
uniform float u_transition;  // 0..1 optical tidal wave on track/space switch
uniform float u_hdrMode;     // 1.0 = output linear scene to fast bloom FBO, 0.0 = direct tonemap fallback
uniform float u_spectrum[64];
uniform vec4 u_ripples[4];   // xy = uv, z = age (sec), w = active
uniform sampler2D u_coverTex;
uniform sampler2D u_prevCoverTex;
uniform float u_coverMix;    // 0..1 GPU liquid crossfade between previous and current album cover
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

// Fast single-tap cover sampler with seamless zero-overhead GPU crossfade on track switch!
vec3 sampleCoverFast(vec2 uv) {
  if (u_hasCover < 0.02) {
    float n = vnoise(uv * 3.0 + u_time * 0.08);
    return mix(governColor(u_primary, 0.22) * 1.3, governColor(u_secondary, 0.50), n);
  }
  vec2 suv = clamp(uv, 0.02, 0.98);
  vec3 curr = texture(u_coverTex, suv).rgb;
  if (u_coverMix < 0.995) {
    vec3 prev = texture(u_prevCoverTex, suv).rgb;
    float m = smoothstep(0.0, 1.0, clamp(u_coverMix, 0.0, 1.0));
    return mix(prev, curr, m);
  }
  return curr;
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

  // Subtle architectural inner glass edge luminescence breathing with chorus arc
  vec2 edgeD = min(uv, 1.0 - uv);
  float minEdge = min(edgeD.x * aspect, edgeD.y);
  col += mix(sec, acc, 0.52) * exp(-minEdge * 30.0) * (0.08 + u_director.x * 0.12 + u_bass * 0.08 + u_beat * 0.07);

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
  float cutRatio;
  float crownTable;
};

// Multi-cut haute-horlogerie / Lalique faceted sapphire crystal SDF (adapts proportions subtly per track!)
float mapCore(vec3 p, PrismParams pr) {
  vec3 rel = p - pr.heroCenter;
  vec3 q = rel;
  q.xz = pr.rotXZ * q.xz;
  q.yz = pr.rotYZ * q.yz;
  q.y *= pr.cutRatio;
  vec3 qt = q;
  qt.xz = rot2(qt.y * pr.twist) * qt.xz;

  float oct1 = sdOctahedron(qt, pr.pulse) - 0.011;
  vec3 q2 = qt;
  q2.xz = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q2.xz;
  float oct2 = sdOctahedron(q2, pr.pulse * 0.962) - 0.011;
  // Secondary 22.5-deg baguette facet cut + crisp jewel crown/culet table truncation
  vec3 q3 = qt;
  q3.xz = mat2(0.9239, -0.3827, 0.3827, 0.9239) * q3.xz;
  float oct3 = sdOctahedron(q3, pr.pulse * 0.988) - 0.011;
  float crownCut = abs(qt.y) - pr.pulse * pr.crownTable;
  return max(max(oct1, max(oct2 * 0.955, oct3 * 0.975)), crownCut);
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
  float tickStrength,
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

  // Horological astrolabe micro-graduations along the primary platinum orbit (glints as comets sweep past!)
  float tickBand = exp(-pow((dTube - w * 3.1) / max(w * 1.15, 0.001), 2.0));
  float tickPattern = pow(max(0.0, cos(ang * 36.0)), 22.0);
  float majorTicks = pow(max(0.0, cos(ang * 6.0)), 44.0) * 0.85;
  float tickGlint = (tickPattern * 0.55 + majorTicks) * tickBand * tickStrength * (0.28 + comet1 * 0.95 + comet2 * 0.75 + aniso * 0.45);

  vec3 ringTint = mix(sec * 0.90, mix(acc, vec3(1.18, 1.15, 1.12), 0.52), 0.55 + aniso * 0.35);
  vec3 cometCol = mix(acc, vec3(1.32, 1.28, 1.24), 0.62);

  vec3 colRing = dispCore * ringTint * (0.46 + aniso * 0.42) * audioRipple
               + ringTint * aura * (0.14 + u_director.x * 0.11)
               + mix(ringTint, vec3(1.22, 1.18, 1.12), 0.55) * tickGlint
               + cometCol * (coreG * 0.95 + aura * 0.42) * (comet1 + comet2 * 0.72) * (0.62 + u_beat * 0.52 + u_director.y * 0.42);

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
  float sectionLift = u_director.x;
  float airShimmer = u_director.y;
  float grooveFlow = u_director.z;

  // Clean right-side editorial showcase (never invades left-side lyrics!) or centered hero in zen/empty mode
  float portraitMix = smoothstep(0.92, 0.72, aspect);
  float heroX = mix(0.62, 0.0, u_centerMix) * (1.0 - portraitMix);
  vec2 heroScreen = vec2(mix(0.26 * aspect, 0.0, u_centerMix) * (1.0 - portraitMix), mix(0.02, 0.14, portraitMix));

  // 1. Full-Bleed Fluid Album Cover Darkroom + Incoming Beam -> Refracted Prism Spectrum Theater!
  vec2 heroUv = vec2(mix(0.76, 0.5, max(u_centerMix, portraitMix)), mix(0.52, 0.64, portraitMix));
  vec2 pulsedUv = (uv - heroUv) * (1.0 - beatKick * 0.015 - subThump * 0.008) + heroUv;
  vec2 bgWarp = vec2(
    fbm(p * 1.10 + vec2(t * 0.14 + grooveFlow * 0.08, -t * 0.11)),
    fbm(p * 1.10 + vec2(-t * 0.12, t * 0.15) + vec2(2.7, 4.1))
  ) - 0.5;
  vec3 bg = mix(vec3(0.012, 0.014, 0.024), pri * 0.78, 0.78);
  bg = mix(bg, sec * (0.44 + sectionLift * 0.18), smoothstep(0.18, 0.90, bgWarp.x + 0.52) * 0.48);

  if (u_hasCover > 0.02) {
    vec2 coverScale = aspect >= 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
    vec2 baseCovUv = (pulsedUv - 0.5) * coverScale * 0.88 + 0.5 + bgWarp * 0.055;
    float bR = 0.018;
    vec3 c0 = sampleCoverFast(baseCovUv + vec2( bR,  bR * 0.6));
    vec3 c1 = sampleCoverFast(baseCovUv + vec2(-bR,  bR * 0.7));
    vec3 c2 = sampleCoverFast(baseCovUv + vec2( bR * 0.6, -bR));
    vec3 c3 = sampleCoverFast(baseCovUv + vec2(-bR, -bR * 0.6));
    vec3 softCov = (c0 + c1 + c2 + c3) * 0.25;
    vec3 fluidCov = sampleFluidCoverMesh(pulsedUv * 0.86 + 0.07 + bgWarp * 0.04, u_time * 0.28 + grooveFlow * 0.12);
    vec3 lushCov = governColor(boostVibrance(mix(softCov, fluidCov, 0.45), 1.36), 0.42 + sectionLift * 0.08);
    bg = mix(bg, lushCov * 0.82, smoothstep(0.02, 0.85, u_hasCover) * 0.78);
  }

  // Real physical optical caustics cast across the darkroom space
  vec2 rayD = p - heroScreen;
  float rayDist = length(rayD);
  float caust = opticalCaustics(p * 1.55 + (u_mouse - 0.5) * 0.16, u_time * 0.42 + grooveFlow * 0.22);
  float caustMask = exp(-rayDist * rayDist * (0.85 - sectionLift * 0.22));
  bg += mix(sec, acc, 0.55) * caust * caustMask * (0.065 + sectionLift * 0.11 + beatKick * 0.08);

  // (1a) Incoming Sculptural Cinema Light Shaft entering the crystal from upper-left!
  vec2 inDir = normalize(vec2(1.0, -0.32));
  vec2 inNorm = vec2(-inDir.y, inDir.x);
  float inAlong = dot(rayD, -inDir); // > 0 on incoming left side
  float inPerp = dot(rayD, inNorm);
  float inMask = smoothstep(-0.04, 0.20, inAlong) * exp(-max(0.0, inAlong) * 0.55);
  float inCore = exp(-pow(inPerp / (0.011 + inAlong * 0.014), 2.0));
  float inHalo = exp(-pow(inPerp / (0.095 + inAlong * 0.055), 2.0)) * 0.22;
  vec3 inBeamCol = mix(vec3(1.08, 1.04, 0.98), acc, 0.26);
  bg += inBeamCol * (inCore * 0.44 + inHalo) * inMask * (0.62 + sectionLift * 0.34 + beatKick * 0.18);

  // (1b) Refracted Optical Prism Dispersion Fan — 5 Braided Liquid-Spectrum Silk Ribbons exiting the crystal!
  // On centered/zen mode fans right; in side-stage mode fans boldly across upper/right/lower space!
  float fanSide = smoothstep(-0.08, 0.16, rayD.x);
  float fanOut = max(0.0, rayD.x);
  float fanReach = fanSide * exp(-fanOut * (0.72 - sectionLift * 0.18));
  float fanLive = sampleSpecSoft(clamp(uv.x, 0.02, 0.98));
  vec3 prismRibbons = vec3(0.0);
  for (int bIdx = 0; bIdx < 5; bIdx++) {
    float fb = float(bIdx) / 4.0; // 0..1 across physical optical spectrum
    float spreadAng = mix(0.30, -0.42, fb) + (u_mouse.y - 0.5) * 0.12;
    float waveBend = sin(fanOut * (4.2 + fb * 1.8) - u_time * (0.95 + fb * 0.16) - grooveFlow * 0.45 + fb * 1.4)
                   * (0.024 + fanLive * 0.036 + beatKick * 0.018) * smoothstep(0.0, 0.32, fanOut);
    float targetY = spreadAng * fanOut + waveBend;
    float dBand = rayD.y - targetY;
    float bandW = 0.018 + fanOut * (0.058 + sectionLift * 0.024);
    float coreB = exp(-pow(dBand / (bandW * 0.42), 2.0));
    float veilB = exp(-pow(dBand / (bandW * 1.85), 2.0)) * 0.32;
    // Harmonized museum-grade spectral dispersion (ruby-amber -> champagne -> cyan-emerald -> sapphire-violet)
    vec3 rawSpec = 0.54 + 0.46 * cos(vec3(0.15, 2.25, 4.35) + fb * 4.4);
    vec3 bandCol = governColor(mix(rawSpec, mix(sec, acc, 0.55), 0.34), 0.88);
    prismRibbons += bandCol * (coreB * 0.34 + veilB * 0.36);
  }
  bg += prismRibbons * fanReach * (0.48 + sectionLift * 0.44 + fanLive * 0.32 + beatKick * 0.22 + snareSnap * 0.14);

  // Subtle beat-triggered prismatic acoustic pressure ring radiating outward from the crystal
  float shockR = 0.28 + (1.0 - clamp(beatKick, 0.0, 1.0)) * 0.62;
  float shockEnv = smoothstep(0.08, 0.32, beatKick) * exp(-rayDist * 1.60);
  float sR = exp(-pow((rayDist - (shockR + 0.014)) * 26.0, 2.0));
  float sG = exp(-pow((rayDist -  shockR         ) * 30.0, 2.0));
  float sB = exp(-pow((rayDist - (shockR - 0.014)) * 26.0, 2.0));
  bg += vec3(sR, sG, sB) * mix(acc, vec3(1.10, 1.08, 1.06), 0.38) * shockEnv * 0.16;

  // Gentle velvet reading pocket on the left editorial side so lyrics stay effortlessly legible
  float leftPocket = (1.0 - u_centerMix) * exp(-pow((uv.x - 0.28) * 2.0, 2.0)) * exp(-pow((uv.y - 0.52) * 1.55, 2.0));
  bg *= mix(1.0, 0.62, leftPocket);
  bg = governColor(bg, 0.38 + sectionLift * 0.07 + beatKick * 0.03);

  // 2. Camera & Poised Rhythm-Driven Optical Crystal Rig (weighted presence, never deforms or jitters!)
  float portraitCamZ = mix(4.15, clamp(2.85 / max(aspect, 0.36), 4.15, 6.45), portraitMix);
  vec3 ro = vec3(0.0, 0.0, portraitCamZ);
  vec3 rd = normalize(vec3(p, -1.72));
  // Weighted acoustic levitation & subtle forward Z-breath on kicks
  vec3 heroCenter = vec3(
    heroX,
    0.04 + portraitMix * 0.42 + 0.020 * sin(t * 1.10) + beatKick * 0.022,
    beatKick * 0.11 + subThump * 0.05
  );

  vec2 mOff = (u_mouse - 0.5) * 1.10;
  PrismParams pr;
  pr.heroCenter = heroCenter;
  // Smooth gyroscopic cadence + crisp architectural facet integrity
  pr.rotXZ = rot2(t * 0.34 + rhythmPhase * 0.26 + beatKick * 0.08 + mOff.x * 0.85);
  pr.rotYZ = rot2(0.20 * sin(t * 0.36) + (beatKick - snareSnap) * 0.07 - mOff.y * 0.68);
  pr.shardRot = rot2(t * 1.05 + rhythmPhase * 0.65);
  pr.pulse = 0.60 + subThump * 0.048 + beatKick * 0.062 + sectionLift * 0.025;
  pr.twist = 0.12 + u_mid * 0.22 + beatKick * 0.15 + snareSnap * 0.07 + sin(t * 0.68) * 0.06;
  // Deterministic per-track precious stone cut (cathedral spire -> imperial emerald sapphire)
  float cutHash = fract(sin(u_seed * 19.317 + 1.7) * 43758.5453);
  pr.cutRatio = mix(0.80, 0.98, cutHash);
  pr.crownTable = mix(0.79, 0.91, fract(cutHash * 7.31));

  // Compact jewel satellites breathe outward gracefully on bass kicks
  float a0 = t * 0.55 + rhythmPhase * 0.30;
  float a1 = t * 0.72 + rhythmPhase * 0.38 + 2.094;
  float a2 = t * 0.88 + rhythmPhase * 0.44 + 4.188;
  float sling = 1.0 + beatKick * 0.10 + subThump * 0.045;
  pr.shard0 = heroCenter + vec3(cos(a0) * 0.76 * sling, sin(a0 * 1.3) * 0.34 * sling, sin(a0) * 0.56);
  pr.shard1 = heroCenter + vec3(cos(a1) * 0.85 * sling, sin(a1 * 1.3 + 1.0) * 0.34 * sling, sin(a1) * 0.62);
  pr.shard2 = heroCenter + vec3(cos(a2) * 0.90 * sling, sin(a2 * 1.3 + 2.0) * 0.32 * sling, sin(a2) * 0.66);

  // Precompute orthonormal bases for twin analytical 3D optical rings (poised gyroscopic precession)
  vec3 r1N = normalize(vec3(
    sin(0.55 + mOff.x * 0.32 + beatKick * 0.085) * cos(t * 0.18 + rhythmPhase * 0.10),
    cos(1.06 - mOff.y * 0.32 - snareSnap * 0.075),
    sin(1.06 - mOff.y * 0.32) * 0.68
  ));
  vec3 r1U = normalize(cross(abs(r1N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), r1N));
  vec3 r1V = cross(r1N, r1U);

  vec3 r2N = normalize(vec3(
    -cos(0.68 - mOff.x * 0.24 - snareSnap * 0.085) * 0.75,
    sin(0.76 + mOff.y * 0.26 + beatKick * 0.085),
    cos(0.76 + mOff.y * 0.26) * 0.72
  ));
  vec3 r2U = normalize(cross(abs(r2N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), r2N));
  vec3 r2V = cross(r2N, r2U);

  float ring1R = 0.80 + subThump * 0.055 + beatKick * 0.075 + sectionLift * 0.035;
  float ring2R = 0.94 + u_mid * 0.050 + snareSnap * 0.065 + beatKick * 0.035 + sectionLift * 0.030;
  float ringClock = t + rhythmPhase * 0.22;
  RingEval ring1 = evalAnalyticalRing(ro, rd, heroCenter, r1U, r1V, r1N, ring1R, 0.0044 + beatKick * 0.0010, 1.20, 0.4, 1.0, sec, acc, ringClock);
  RingEval ring2 = evalAnalyticalRing(ro, rd, heroCenter, r2U, r2V, r2N, ring2R, 0.0030 + snareSnap * 0.0009, -0.92, 2.5, 0.0, sec, acc, ringClock);

  // 3. Dynamic Bounding-Sphere Accelerated Dual-Interface Crystal Raymarch
  vec3 oc = ro - heroCenter;
  float b = dot(oc, rd);
  float boundR = 1.18 + beatKick * 0.12 + subThump * 0.05;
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
      float disp = 0.038 + u_mid * 0.030 + beatKick * 0.042 + snareSnap * 0.028;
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

      // Suspended internal optical caustic web + chorus-reactive liquid-light heart inside the quartz!
      float internalCaust = opticalCaustics(rdIn.xy * 3.1 + (hitPos.xy - heroCenter.xy) * 2.2, u_time * 0.36 + grooveFlow * 0.35);
      float innerCore = exp(-pow(thickness - 0.76, 2.0) * 4.2) * (0.08 + sectionLift * 0.18 + subThump * 0.12 + beatKick * 0.14);
      vec3 internalLight = mix(sec, acc, 0.56) * innerCore
                         + mix(acc, prismSpectrum, 0.38) * internalCaust * crystalTrans * (0.07 + sectionLift * 0.18 + beatKick * 0.10);
      refracted += internalLight + backRidgeGlow * (1.0 + sectionLift * 0.35 + snareSnap * 0.42 + beatKick * 0.34);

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

      // Restrained, surgical luxury prism dispersion strictly on cut bevel edges & grazing rim
      vec3 bevelCol = mix(vec3(1.16, 1.14, 1.12), prismSpectrum, 0.40 + beatKick * 0.12);
      crystalCol += bevelCol * facetEdge * (0.38 + u_treble * 0.28 + beatKick * 0.26 + snareSnap * 0.24);
      crystalCol += mix(sec, acc, 0.55) * rimFire * (0.32 + u_bloom * 0.18 + beatKick * 0.17);
      crystalCol += prismSpectrum * rimFire * (0.20 + u_treble * 0.22 + beatKick * 0.22 + snareSnap * 0.16);
      crystalCol += vec3(1.36, 1.33, 1.28) * spec1 * glassSpecWeight * (0.88 + u_treble * 0.36 + snareSnap * 0.24);
      crystalCol += mix(acc, vec3(0.62, 0.92, 1.0), 0.48) * spec2 * glassSpecWeight * (0.46 + beatKick * 0.18);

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

  // 5. Lower Gallery-Floor Silky Prismatic Acoustic Reflection Horizon
  float specV = sampleSpecSoft(uv.x);
  float horizonY = 0.155 + specV * (0.068 + subThump * 0.032 + beatKick * 0.024) + sin(uv.x * 7.5 + u_time * 1.10 + rhythmPhase * 0.32) * (0.004 + beatKick * 0.003);
  float dRib = uv.y - horizonY;
  float edgeFade = smoothstep(0.0, 0.14, uv.x) * smoothstep(1.0, 0.86, uv.x);
  float ribDisp = 0.0017 * (0.55 + specV + beatKick * 0.48);
  vec3 silkCore = vec3(
    exp(-pow((dRib - ribDisp) / 0.0024, 2.0)),
    exp(-pow( dRib            / 0.0022, 2.0)),
    exp(-pow((dRib + ribDisp) / 0.0024, 2.0))
  );
  float silkMist = exp(-pow(dRib / 0.026, 2.0)) * 0.24;
  vec3 silkTint = mix(acc, vec3(1.16, 1.13, 1.09), 0.42);
  col += (silkCore * silkTint * 0.76 + mix(sec, acc, 0.55) * silkMist) * edgeFade * (0.28 + specV * 0.62 + beatKick * 0.22 + u_bloom * 0.18);

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// SPACE 2: LIQUID VINYL 7.0 — 3D Cinema-Perspective Liquid Obsidian Cymatic Vinyl
//          True Analytical 3D Tilted Smoked-Crystal Platter × Cymatic Water-Groove Ripples
//          × Obsidian Mirror-Lake Reflection × Volumetric Optical Laser Stylus
// ============================================================================
export const LIQUID_VINYL_FRAG = `${SHARED_GLSL_HEADER}

float sampleVinylSpecSoft(float x) {
  return sampleSpec(x - 0.018) * 0.25 + sampleSpec(x) * 0.50 + sampleSpec(x + 0.018) * 0.25;
}

// Analytical 3D closest distance between camera ray (ro, rd) and line segment (a, b); returns vec2(dist, segT)
vec2 raySegmentDist(vec3 ro, vec3 rd, vec3 a, vec3 b) {
  vec3 ba = b - a;
  vec3 oa = ro - a;
  float baba = dot(ba, ba);
  float bard = dot(ba, rd);
  float baoa = dot(ba, oa);
  float rdoa = dot(rd, oa);
  float denom = max(baba - bard * bard, 0.0001);
  float tSeg = clamp((baoa - bard * rdoa) / denom, 0.0, 1.0);
  vec3 pSeg = a + ba * tSeg;
  float tRay = max(0.0, dot(pSeg - ro, rd));
  vec3 pRay = ro + rd * tRay;
  return vec2(length(pRay - pSeg), tSeg);
}

// Luxury darkroom sky / studio environment reflected on the liquid vinyl & mirror lake
vec3 sampleVinylStudioSky(vec3 dir, vec2 baseUv, vec3 pri, vec3 sec, vec3 acc, float t, float sectionLift) {
  float gy = smoothstep(-0.35, 0.85, dir.y);
  vec3 env = mix(vec3(0.014, 0.016, 0.026), pri * 0.72, 0.72);
  env = mix(env, sec * (0.58 + sectionLift * 0.22), smoothstep(0.15, 0.92, gy) * 0.52);

  if (u_hasCover > 0.02) {
    vec2 envUv = clamp(baseUv + dir.xy * 0.28, 0.03, 0.97);
    vec3 cov = sampleFluidCoverMesh(envUv, t * 0.45);
    vec3 sharpCov = governColor(boostVibrance(sampleCoverFast(envUv), 1.38), 0.56);
    env = mix(env, mix(cov, sharpCov, 0.42) * (0.92 + sectionLift * 0.24), smoothstep(0.02, 0.85, u_hasCover) * 0.72);
  }

  // Slender cinema studio softbox light strips gliding overhead
  float bar1 = exp(-pow(dir.x * 0.76 - dir.y * 0.65 + 0.12, 2.0) * 110.0) * smoothstep(-0.1, 0.8, dir.z);
  float bar2 = exp(-pow(dir.x * 0.52 + dir.y * 0.85 - 0.58, 2.0) * 120.0);
  vec3 warmBar = mix(vec3(1.14, 1.06, 0.96), acc, 0.32);
  env += warmBar * bar1 * (0.68 + sectionLift * 0.30);
  env += mix(acc, vec3(0.68, 0.92, 1.05), 0.48) * bar2 * (0.48 + sectionLift * 0.22);
  return env;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 mOff = u_mouse - 0.5;
  float t = u_time;

  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float rhythmPhase = u_rhythm.w;
  float sectionLift = u_director.x;
  float airShimmer = u_director.y;
  float grooveFlow = u_director.z;

  float playSmooth = u_playState.x;
  float vinylAngle = u_playState.y;
  float songProgress = u_playState.z;

  vec3 pri = governColor(u_primary, 0.17);
  vec3 sec = governColor(u_secondary, 0.46);
  vec3 acc = governColor(u_accent, 0.78);
  vec3 warmChampagne = mix(vec3(1.06, 0.95, 0.82), acc, 0.42);

  // 1. Iconic 3/4 Cinema Camera Rig overlooking floating 3D Liquid Obsidian Vinyl & Mirror Lake
  vec3 ro = vec3(mOff.x * 0.22, 1.32 - mOff.y * 0.16, 3.22);
  vec3 lookAt = vec3(0.0, -0.08, 0.0);
  vec3 camF = normalize(lookAt - ro);
  vec3 camR = normalize(cross(camF, vec3(0.0, 1.0, 0.0)));
  vec3 camU = cross(camR, camF);
  vec3 rd = normalize(camF * 1.72 + camR * p.x + camU * p.y);

  // Aspect-adaptive editorial framing: entire 3D platter + orbital silk stays inside left stage on desktop,
  // and scales proportionally in upper showcase center on mobile portrait (aspect < 0.92) without side clipping!
  float portraitMix = smoothstep(0.92, 0.72, aspect);
  float edCenterX = -0.515 * aspect;
  float edDiscR = clamp(0.392 * aspect, 0.54, 0.72);
  float portraitDiscR = clamp(aspect * 0.74, 0.36, 0.76);
  vec3 discCenter = vec3(
    mix(edCenterX, 0.0, max(u_centerMix, portraitMix)),
    0.04 + portraitMix * 0.34 + sin(t * 0.95) * 0.014 + beatKick * 0.018,
    0.0
  );
  float baseDiscR = mix(edDiscR, 0.94, u_centerMix);
  float discR = mix(baseDiscR, portraitDiscR, portraitMix) * (1.0 + subThump * 0.014 + beatKick * 0.018);
  float labelR = discR * 0.405;
  float halfThick = mix(0.022, 0.026, u_centerMix);

  // Tilt platter ~20 deg toward viewer (+23 deg camera elevation = iconic 43 deg B&O sculpture angle!)
  float pitch = 0.34 - mOff.y * 0.11 + sin(t * 0.55) * 0.018;
  float rollX = mix(0.08, 0.0, u_centerMix) + mOff.x * 0.10;
  vec3 discN = normalize(vec3(rollX, cos(pitch), sin(pitch)));
  vec3 discU = normalize(cross(vec3(0.0, 0.0, -1.0), discN));
  vec3 discV = cross(discN, discU);
  vec3 topCenter = discCenter + discN * halfThick;
  vec3 botCenter = discCenter - discN * halfThick;

  // 2. Full-Screen Seamless Unified Fluid Album Cover Atmosphere (matching 声学星海's edge-to-edge luxury!)
  vec2 flowWarp = vec2(
    fbm(p * 1.15 + vec2(t * 0.08, -t * 0.06)),
    fbm(p * 1.15 + vec2(-t * 0.07, t * 0.09) + vec2(3.2, 1.7))
  ) - 0.5;
  vec3 col = mix(vec3(0.012, 0.014, 0.024), pri * 0.78, 0.78);
  col = mix(col, sec * (0.48 + sectionLift * 0.16), smoothstep(0.18, 0.92, flowWarp.x + 0.52) * 0.44);

  if (u_hasCover > 0.02) {
    vec2 coverScale = aspect >= 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
    vec2 baseCovUv = (uv - 0.5) * coverScale * 0.88 + 0.5 + flowWarp * 0.055 - mOff * 0.024;
    float blurR = 0.020;
    vec3 s0 = sampleCoverFast(baseCovUv + vec2( blurR,  blurR * 0.6));
    vec3 s1 = sampleCoverFast(baseCovUv + vec2(-blurR,  blurR * 0.7));
    vec3 s2 = sampleCoverFast(baseCovUv + vec2( blurR * 0.6, -blurR));
    vec3 s3 = sampleCoverFast(baseCovUv + vec2(-blurR, -blurR * 0.6));
    vec3 softCov = (s0 + s1 + s2 + s3) * 0.25;
    vec3 fluidCov = sampleFluidCoverMesh(uv * 0.84 + 0.08 + flowWarp * 0.05, t * 0.24 + grooveFlow * 0.10);
    vec3 richBg = governColor(boostVibrance(mix(softCov, fluidCov, 0.44), 1.34), 0.42 + sectionLift * 0.08);
    col = mix(col, richBg * 0.86, smoothstep(0.02, 0.85, u_hasCover) * 0.84);
  }

  // Sweeping atmospheric cinema skylight beam & soft bokeh caustics across the darkroom sky
  vec2 discScreenGuess = vec2(mix(-0.24 * aspect, 0.0, u_centerMix), 0.0);
  vec2 skyBeam = p - vec2(discScreenGuess.x + 0.18, 0.78);
  float skyAng = atan(skyBeam.x, -skyBeam.y) + mOff.x * 0.10;
  float skyShaft = exp(-skyAng * skyAng * 7.0) * smoothstep(-0.55, 0.65, p.y);
  col += mix(warmChampagne, acc, 0.42) * skyShaft * (0.095 + sectionLift * 0.085 + airShimmer * 0.045);

  // 3. Obsidian Acoustic Mirror-Lake Floor (y = -0.44) with Physical Concentric Water Ripples & True Reflection!
  float lakeY = -0.44;
  float tLake = -1.0;
  if (rd.y < -0.002) {
    tLake = (lakeY - ro.y) / rd.y;
  }
  if (tLake > 0.1 && tLake < 28.0) {
    vec3 lakePos = ro + rd * tLake;
    vec2 lakeD = lakePos.xz - discCenter.xz;
    float lakeR = length(lakeD);
    float lakeAng = atan(lakeD.y, lakeD.x);
    float lakeFade = exp(-tLake * 0.145) * smoothstep(26.0, 4.0, tLake);

    // Expanding physical soundwave ripples radiating across the mirror lake beneath the floating vinyl!
    float liveSpec = sampleVinylSpecSoft(lakeAng / (2.0 * PI) + 0.5 + t * 0.015);
    float ripEnv = exp(-lakeR * 0.42) * (0.28 + subThump * 0.65 + beatKick * 0.58 + sectionLift * 0.25);
    float ripWave = sin(lakeR * 11.5 - t * 2.85 - rhythmPhase * 1.15 - liveSpec * 2.2);
    float ripSlope = cos(lakeR * 11.5 - t * 2.85 - rhythmPhase * 1.15 - liveSpec * 2.2) * ripEnv * 0.055;
    vec2 radDir = lakeD / max(lakeR, 0.001);
    float microWater = (fbm(lakePos.xz * 2.4 + vec2(t * 0.18, -t * 0.14)) - 0.5) * 0.035;
    vec3 lakeN = normalize(vec3(radDir.x * ripSlope + microWater, 1.0, radDir.y * ripSlope - microWater));

    vec3 lakeReflDir = reflect(rd, lakeN);
    vec3 lakeSky = sampleVinylStudioSky(lakeReflDir, uv, pri, sec, acc, t, sectionLift);
    float lakeFresnel = 0.12 + 0.88 * pow(1.0 - clamp(dot(-rd, lakeN), 0.0, 1.0), 3.6);

    // Reflected glowing aura & underside shadow of the hovering 3D vinyl platter on the obsidian water!
    float underShadow = smoothstep(discR * 0.45, discR * 1.25, lakeR);
    float rimGlowRefl = exp(-pow((lakeR - discR * 1.02) / 0.32, 2.0));
    float rippleCrest = pow(max(0.0, ripWave), 10.0) * ripEnv * smoothstep(discR * 0.65, discR * 1.15, lakeR);
    float lakeCaust = opticalCaustics(lakePos.xz * 1.15 + radDir * ripSlope * 3.0, t * 0.42);

    vec3 lakeCol = mix(vec3(0.009, 0.011, 0.018), lakeSky * 0.72, lakeFresnel * 0.76);
    lakeCol *= mix(0.42, 1.0, underShadow);
    lakeCol += mix(sec, acc, 0.55) * rimGlowRefl * (0.24 + sectionLift * 0.16 + beatKick * 0.14);
    lakeCol += mix(acc, warmChampagne, 0.48) * rippleCrest * (0.22 + beatKick * 0.18);
    lakeCol += mix(sec, acc, 0.50) * lakeCaust * exp(-lakeR * 0.46) * (0.065 + sectionLift * 0.08 + beatKick * 0.06);

    // Horizon mist blend so mirror lake melts seamlessly into the full-bleed fluid cover sky!
    col = mix(col, lakeCol, clamp(lakeFade * 0.92, 0.0, 0.92));
  }

  // Calm velvet right-stage reading pocket so lyrics & placard remain effortlessly legible
  float rightPocket = (1.0 - u_centerMix) * exp(-pow((uv.x - 0.73) * 1.85, 2.0)) * exp(-pow((uv.y - 0.52) * 1.58, 2.0));
  col *= mix(1.0, 0.62, rightPocket);

  // 4. Analytical 3D Ray-Plane Intersection with Floating Liquid-Obsidian Vinyl Slab + Tilted Silk Rings!
  float denom = dot(rd, discN);
  float vinylDepth = 999.0;
  float activeGrooveR = mix(discR * 0.915, labelR * 1.12, clamp(songProgress, 0.0, 1.0));
  // Left-front groove landing trajectory (completely clear of right-column lyrics!)
  float contactAng = 2.66 - songProgress * 0.26;
  vec3 stylusPos = topCenter + (discU * cos(contactAng) + discV * sin(contactAng)) * activeGrooveR;

  if (abs(denom) > 0.001) {
    float tTop = dot(topCenter - ro, discN) / denom;
    float tBot = dot(botCenter - ro, discN) / denom;

    if (tTop > 0.1) {
      vec3 hitTop = ro + rd * tTop;
      vec3 qTop = hitTop - topCenter;
      vec2 localTop = vec2(dot(qTop, discU), dot(qTop, discV));
      float rTop = length(localTop);
      float angTop = atan(localTop.y, localTop.x);

      vec3 hitBot = ro + rd * max(tBot, 0.1);
      vec3 qBot = hitBot - botCenter;
      vec2 localBot = vec2(dot(qBot, discU), dot(qBot, discV));
      float rBot = length(localBot);

      float pxWorld = tTop / (1.72 * max(u_res.y, 1.0));
      float aaW = max(pxWorld * 1.8, 0.003);

      // (4a) Twin Braided Liquid-Silk Acoustic Filaments orbiting tightly in the 3D tilted platter plane!
      if (rTop > discR * 0.96 && rTop < discR * 1.48) {
        float polarU = fract(angTop / (2.0 * PI) + 0.5 + t * 0.018);
        float pSpec = sampleVinylSpecSoft(polarU);
        float wave1 = discR * 1.072 + sin(angTop * 4.0 - t * 1.5 + rhythmPhase * 0.4) * 0.015 + pSpec * (0.088 + subThump * 0.042 + beatKick * 0.036);
        float wave2 = discR * 1.124 + cos(angTop * 6.0 + t * 1.2 - rhythmPhase * 0.3) * 0.018 + pSpec * (0.068 + u_mid * 0.040 + snareSnap * 0.030);

        float dW1 = rTop - wave1;
        float dW2 = rTop - wave2;
        float rw = max(0.0055, pxWorld * 2.1);
        float dispS = rw * (0.65 + pSpec * 0.75 + beatKick * 0.55);

        vec3 silk1 = vec3(
          exp(-pow((dW1 - dispS) / rw, 2.0)),
          exp(-pow( dW1          / rw, 2.0)),
          exp(-pow((dW1 + dispS) / rw, 2.0))
        );
        float silk1Halo = exp(-pow(dW1 / (rw * 7.5), 2.0)) * 0.24;
        float silk2 = exp(-pow(dW2 / (rw * 1.15), 2.0));
        float silk2Halo = exp(-pow(dW2 / (rw * 6.5), 2.0)) * 0.16;

        // Prismatic crossing pearl spark where the twin 3D liquid-silk rings intersect!
        float crossP = exp(-pow((wave1 - wave2) / 0.026, 2.0)) * exp(-pow((rTop - (wave1 + wave2) * 0.5) / 0.040, 2.0));
        vec3 iridRing = 0.54 + 0.46 * cos(vec3(0.0, 2.094, 4.188) + angTop * 2.0 - t * 0.55);
        vec3 col1 = governColor(mix(mix(acc, warmChampagne, 0.35), iridRing, 0.32), 0.92);
        vec3 col2 = governColor(mix(sec, iridRing.brg, 0.42), 0.86);

        float frontDepthCue = clamp(1.08 - (tTop - length(discCenter - ro)) * 0.34, 0.45, 1.22);
        col += (silk1 * mix(col1, vec3(1.16, 1.14, 1.10), 0.30) * 0.68 + col1 * silk1Halo
              + col2 * (silk2 * 0.44 + silk2Halo)
              + mix(col1 + col2, vec3(1.24, 1.20, 1.16), 0.52) * crossP * 0.48)
              * frontDepthCue * (0.42 + pSpec * 0.65 + sectionLift * 0.30 + beatKick * 0.25);
      }

      // (4b) 3D Exposed Crystal-Glass Rim Thickness along the front beveled slab edge!
      float topMask = smoothstep(discR + aaW, discR - aaW, rTop);
      float botMask = smoothstep(discR + aaW, discR - aaW, rBot);
      float rimEdgeMask = clamp(botMask - topMask, 0.0, 1.0);

      if (rimEdgeMask > 0.005) {
        vec2 edgeDir = localBot / max(rBot, 0.001);
        vec3 edgeN = normalize(discU * edgeDir.x + discV * edgeDir.y + discN * 0.18);
        vec3 edgeRefl = sampleVinylStudioSky(reflect(rd, edgeN), uv, pri, sec, acc, t, sectionLift);
        float edgeSpec = pow(max(dot(edgeN, normalize(vec3(0.45, 0.55, 0.72))), 0.0), 18.0);
        // Horological stroboscopic micro-notches machined around the 3D crystal platter edge!
        float strobeDots = pow(max(0.0, cos((angTop - vinylAngle) * 36.0)), 14.0);
        vec3 rimPrism = 0.54 + 0.46 * cos(vec3(0.0, 2.094, 4.188) + angTop * 3.0 - t * 0.5);
        vec3 rimGlassCol = mix(vec3(0.04, 0.05, 0.09), edgeRefl * 0.95, 0.72)
                         + mix(acc, rimPrism, 0.42) * (0.28 + edgeSpec * 0.75 + beatKick * 0.22)
                         + warmChampagne * strobeDots * (0.34 + edgeSpec * 0.55);
        col = mix(col, rimGlassCol, rimEdgeMask * 0.96);
        vinylDepth = min(vinylDepth, tBot);
      }

      // (4c) Hero Top Face: Spinning Sapphire-Domed Album Art + Liquid-Obsidian Cymatic Grooves!
      if (topMask > 0.005) {
        vinylDepth = min(vinylDepth, tTop);
        float spinAng = angTop - vinylAngle;
        float grooveZone = smoothstep(labelR - 0.008, labelR + 0.015, rTop);

        // Real-time Cymatics Acoustic Water-Wave Ripple Field on the spinning liquid-obsidian surface!
        float specAtAngle = sampleVinylSpecSoft(fract(angTop / (2.0 * PI) + 0.5 + t * 0.014));
        float cymAmp = grooveZone * (0.018 + subThump * 0.058 + beatKick * 0.062 + sectionLift * 0.028);
        float cymPhase = rTop * 25.0 - t * 3.1 - rhythmPhase * 1.15 - specAtAngle * 2.4;
        float cymDr = cos(cymPhase) * (0.65 + 0.35 * cos(angTop * 4.0 - t * 0.75)) * cymAmp;
        float cymDa = -sin(cymPhase) * sin(angTop * 4.0 - t * 0.75) * cymAmp * 0.45;

        // Micro-groove radial surface modulation (76 precision lathe-cut grooves + glossy LP track pause bands)
        float normR = clamp((rTop - labelR) / max(discR - labelR, 0.001), 0.0, 1.0);
        float isBandGap = exp(-pow((normR - 0.30) * 65.0, 2.0))
                        + exp(-pow((normR - 0.62) * 65.0, 2.0))
                        + exp(-pow((normR - 0.85) * 65.0, 2.0));
        float grooveWave = sin(normR * 235.0) * (1.0 - clamp(isBandGap, 0.0, 1.0)) * grooveZone;
        float grooveSlope = grooveWave * 0.042;

        vec2 rad2 = localTop / max(rTop, 0.001);
        vec2 tan2 = vec2(-rad2.y, rad2.x);
        // Curved sapphire crystal dome normal over center label, cymatic liquid-obsidian normal over grooves!
        vec2 domeTilt = (1.0 - grooveZone) * (localTop / max(labelR, 0.01)) * 0.28;
        vec3 surfN = normalize(
          discN
          + discU * (rad2.x * (cymDr + grooveSlope) + tan2.x * cymDa + domeTilt.x)
          + discV * (rad2.y * (cymDr + grooveSlope) + tan2.y * cymDa + domeTilt.y)
        );

        float ndotv = clamp(dot(surfN, -rd), 0.0, 1.0);
        float fresnel = 0.06 + 0.94 * pow(1.0 - ndotv, 3.8);
        vec3 reflDir = reflect(rd, surfN);
        vec3 envRefl = sampleVinylStudioSky(reflDir, uv, pri, sec, acc, t, sectionLift);

        // True Anisotropic Vinyl Butterfly Specular Wings (silky 180g warm obsidian sheen, never stark metal!)
        vec3 worldTan = normalize(discU * tan2.x + discV * tan2.y);
        vec3 keyLight = normalize(vec3(0.45 + mOff.x * 0.7, 0.78, 0.56));
        vec3 halfVec = normalize(keyLight - rd);
        float anisoDot = dot(worldTan, halfVec);
        float butterfly = pow(max(0.0, 1.0 - abs(anisoDot)), 11.0);
        float butterflySharp = pow(max(0.0, 1.0 - abs(anisoDot)), 30.0);
        // Secondary perpendicular chromatic diffraction grating wing
        float diffDot = dot(normalize(discU * rad2.x + discV * rad2.y), halfVec);
        float diffWing = pow(max(0.0, 1.0 - abs(diffDot)), 16.0);
        vec3 diffPrism = 0.54 + 0.46 * cos(vec3(0.0, 2.094, 4.188) + normR * 9.0 + angTop * 2.0 - t * 0.45);

        // Liquid-obsidian smoked polycarbonate groove body
        vec3 grooveBody = mix(vec3(0.014, 0.016, 0.025), pri * 0.42, 0.55);
        // Subtle glowing played-region track sheen + crisp micro-groove catchlights
        float playedMask = smoothstep(activeGrooveR - 0.012, activeGrooveR + 0.012, rTop);
        grooveBody += mix(sec, acc, 0.45) * playedMask * (0.045 + specAtAngle * 0.085);
        grooveBody = mix(grooveBody, envRefl * 0.86, clamp(fresnel * 0.72 + 0.08, 0.0, 0.82));
        // Silky warm butterfly anisotropic reflection + groove diffraction iridescence
        grooveBody += mix(warmChampagne, envRefl + vec3(0.32), 0.44) * butterfly * (0.22 + sectionLift * 0.14 + airShimmer * 0.10);
        grooveBody += mix(warmChampagne, vec3(1.16, 1.13, 1.08), 0.48) * butterflySharp * (0.22 + snareSnap * 0.16);
        grooveBody += diffPrism * diffWing * (0.14 + grooveWave * 0.06 + sectionLift * 0.12 + beatKick * 0.10);
        grooveBody += mix(acc, vec3(1.0), 0.45) * clamp(isBandGap, 0.0, 1.0) * 0.12;

        // Luminous active-progress optical laser groove track ring!
        float activeRing = exp(-pow((rTop - activeGrooveR) / max(0.0055, aaW * 1.8), 2.0));
        grooveBody += mix(acc, vec3(1.25, 1.22, 1.18), 0.55) * activeRing * (0.58 + beatKick * 0.35 + playSmooth * 0.22);

        // Center Spinning High-Resolution Album Cover sealed under Curved Sapphire Dome Lens!
        vec2 spinUv = rot2(-vinylAngle) * (localTop / (labelR * 2.0)) + 0.5;
        vec3 labelCol;
        if (u_hasCover > 0.02) {
          vec3 covRaw = sampleCoverFast(spinUv);
          labelCol = governColor(boostVibrance(covRaw, 1.24), 0.76);
        } else {
          // Bespoke smoked-platinum architectural center medallion when idle
          float medGrad = 0.5 + 0.5 * sin(spinUv.x * 4.0 + spinUv.y * 3.0);
          labelCol = mix(pri * 1.15, mix(sec, acc, 0.55) * 0.75, medGrad);
        }
        // Subtle typography inner hairline ring spinning with the vinyl label
        float labelHairline = exp(-pow((rTop - labelR * 0.88) / max(0.0032, aaW * 1.2), 2.0));
        labelCol += vec3(0.95, 0.93, 0.88) * labelHairline * 0.26;
        // Curved sapphire-crystal dome specular reflection gliding across the spinning cover!
        float domeSpec = pow(max(dot(surfN, halfVec), 0.0), 72.0);
        labelCol = mix(labelCol, envRefl * 0.92, clamp(fresnel * 0.34, 0.0, 0.40));
        labelCol += vec3(1.18, 1.15, 1.10) * domeSpec * 0.55;

        vec3 discSurfCol = mix(labelCol, grooveBody, grooveZone);

        // Precision chamfered sapphire-bezel dividing label and grooves + outer crystal bevel highlight!
        float labelBezel = exp(-pow((rTop - labelR) / max(0.0045, aaW * 1.5), 2.0));
        float outerBevel = exp(-pow((rTop - (discR - 0.008)) / max(0.009, aaW * 2.2), 2.0));
        discSurfCol += mix(vec3(1.15, 1.12, 1.08), acc, 0.32) * labelBezel * 0.42;
        discSurfCol += mix(warmChampagne, vec3(1.22, 1.18, 1.14), 0.50) * outerBevel * (0.48 + fresnel * 0.42);

        // Machined Brushed-Titanium Center Spindle Cap
        float spindleOuter = smoothstep(0.068 + aaW, 0.068 - aaW, rTop);
        float spindlePin = smoothstep(0.032 + aaW, 0.032 - aaW, rTop);
        vec3 spindleCol = mix(vec3(0.05, 0.06, 0.09), mix(acc, vec3(0.96, 0.94, 0.90), 0.65), spindlePin * 0.88);
        discSurfCol = mix(discSurfCol, spindleCol, spindleOuter);

        // Illuminated tangential laser reading arc & local prism flare right beneath the optical laser stylus!
        float dStylus = length(hitTop - stylusPos);
        float readGlow = exp(-dStylus * dStylus * 48.0) * (0.35 + playSmooth * 0.75 + airShimmer * 0.35);
        float tangArc = exp(-pow((rTop - activeGrooveR) / 0.008, 2.0)) * exp(-dStylus * 5.2) * (0.28 + playSmooth * 0.72);
        discSurfCol += mix(acc, vec3(1.30, 1.26, 1.20), 0.58) * (readGlow * 0.65 + tangArc * 0.85);

        col = mix(col, discSurfCol, topMask * 0.985);
      }
    }
  }

  // 5. Sleek Volumetric Optical Laser Stylus Beam descending from upper-left onto the outer-left groove (zero overlap with right lyrics!)
  vec3 emitterPos = topCenter + discU * (-discR * 0.92) + discV * (-discR * 0.34) + discN * 0.86;
  vec2 seg = raySegmentDist(ro, rd, emitterPos, stylusPos);
  float dBeam = seg.x;
  float beamT = seg.y;
  float beamActive = 0.26 + playSmooth * 0.74;
  float beamCore = exp(-pow(dBeam / 0.0042, 2.0));
  float beamHalo = exp(-pow(dBeam / 0.028, 2.0)) * 0.20;
  float beamFade = smoothstep(0.0, 0.18, beamT);
  vec3 laserTint = mix(acc, vec3(1.16, 1.22, 1.30), 0.52);
  col += laserTint * (beamCore * 0.78 + beamHalo) * beamFade * beamActive * (0.76 + airShimmer * 0.32 + snareSnap * 0.24);

  // Floating optical diamond contact spark right where the laser meets the active spinning groove!
  vec3 toSpark = stylusPos - ro;
  float tSpark = dot(toSpark, rd);
  if (tSpark > 0.1 && tSpark <= vinylDepth + 0.08) {
    float dSpark = length(toSpark - rd * tSpark);
    float sparkCore = exp(-pow(dSpark / 0.013, 2.0));
    float sparkBloom = exp(-pow(dSpark / 0.068, 2.0)) * 0.30;
    // Subtle horizontal anamorphic laser flare kiss
    vec3 sparkOff = (ro + rd * tSpark) - stylusPos;
    float flareH = exp(-abs(dot(sparkOff, camR)) * 11.5) * exp(-abs(dot(sparkOff, camU)) * 105.0);
    col += mix(vec3(1.28, 1.24, 1.20), acc, 0.38) * (sparkCore * 0.78 + sparkBloom + flareH * 0.46) * beamActive * (0.72 + beatKick * 0.30 + snareSnap * 0.26);
  }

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

  // 1. Continuous Optical Wave-Slope Field (refracts the full-bleed cover with chorus aperture!)
  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float sectionLift = u_director.x;
  float airShimmer = u_director.y;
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

  // Subtle refractive liquid-light caustics dancing gently across the cover surface (blooms on chorus arcs!)
  float caust = opticalCaustics(p * vec2(1.42, 2.05) + vec2(mOff.x * 0.22, -t * 0.11) + refractVec * 3.8, t * 0.52);
  vec3 caustTint = mix(localCoverTint, mix(sec, acc, 0.52), 0.44);
  col += caustTint * caust * oceanField * (0.042 + sectionLift * 0.085 + u_bass * 0.055 + u_beat * 0.048);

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
  waveLightAccum += heroCore3 * mix(heroTint3, vec3(1.18, 1.16, 1.12), 0.45) * 0.48 * sideFade * lyricQuiet * (0.34 + liveE * 0.56 + airShimmer * 0.46 + sectionLift * 0.22);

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
// SPACE 4: KINETIC MONOLITH 8.1 — Luminous Smoked-Crystal Frosted Fluted Glass Sanctuary
//          14-18 Wide Thick Smoked-Crystal Pillars × Anisotropic Frosted Cover Light
//          × Backlit Stair-Stepped Silk Light Ribbons × Wet-Crystal Fresnel Optics
// ============================================================================
export const KINETIC_MONOLITH_FRAG = `${SHARED_GLSL_HEADER}

float sampleFluteSpec(float x) {
  return sampleSpec(x - 0.022) * 0.24 + sampleSpec(x) * 0.52 + sampleSpec(x + 0.022) * 0.24;
}

// Physical 9-tap anisotropic vertical-elliptical frosted glass diffusion sampler + backlit silk aurora currents!
// Melts ANY busy album cover into deep velvet darks + rich luminous watercolor clouds behind thick smoked crystal,
// while sweeping silk ribbons behind the glass create iconic stair-stepped optical glass refractions!
vec3 sampleFrostedBackdrop(
  vec2 qUv,
  vec2 covScale,
  float covZoom,
  vec2 mOff,
  vec3 pri,
  vec3 sec,
  vec3 acc,
  float t,
  float grooveFlow,
  float sectionLift,
  float beatKick
) {
  // Deep smoked-obsidian darkroom ground (rich midnight depth — ZERO flat chalky grey!)
  float slowCloud = fbm(qUv * vec2(1.45, 1.15) + vec2(t * 0.065 + grooveFlow * 0.04, -t * 0.05));
  vec3 ground = mix(vec3(0.005, 0.007, 0.014), pri * 0.58, 0.68);
  ground += sec * pow(smoothstep(0.30, 0.92, slowCloud), 1.8) * (0.28 + sectionLift * 0.14);

  if (u_hasCover > 0.02) {
    vec2 drift = vec2(sin(t * 0.24 + u_seed) * 0.020, cos(t * 0.19) * 0.016) - mOff * 0.026;
    vec2 baseCovUv = (qUv - 0.5) * covScale * covZoom + 0.5 + drift;

    // Wide anisotropic frosted scatter kernel (strong vertical diffusion along the flute axis, zero jagged edges!)
    float rx = 0.058;
    float ry = 0.142;
    vec3 accCol = sampleCoverFast(baseCovUv) * 0.20;
    accCol += sampleCoverFast(baseCovUv + vec2( rx * 0.55,  0.0      )) * 0.11;
    accCol += sampleCoverFast(baseCovUv + vec2(-rx * 0.55,  0.0      )) * 0.11;
    accCol += sampleCoverFast(baseCovUv + vec2( 0.0,        ry * 0.52)) * 0.11;
    accCol += sampleCoverFast(baseCovUv + vec2( 0.0,       -ry * 0.52)) * 0.11;
    accCol += sampleCoverFast(baseCovUv + vec2( rx,         ry       )) * 0.09;
    accCol += sampleCoverFast(baseCovUv + vec2(-rx,         ry       )) * 0.09;
    accCol += sampleCoverFast(baseCovUv + vec2( rx,        -ry       )) * 0.09;
    accCol += sampleCoverFast(baseCovUv + vec2(-rx,        -ry       )) * 0.09;

    vec3 fluidSoft = sampleFluidCoverMesh(qUv * 0.72 + 0.14 + drift * 0.5, t * 0.36 + grooveFlow * 0.08);
    vec3 frostedArt = mix(accCol, fluidSoft, 0.28);
    // Deep chiaroscuro backlit crystal curve: velvety deep shadows + jewel-rich glowing color fields!
    frostedArt = pow(max(frostedArt, vec3(0.001)), vec3(1.34)) * 1.38;
    frostedArt = governColor(boostVibrance(frostedArt, 1.34), 0.58 + sectionLift * 0.10);
    ground = mix(ground, frostedArt * 0.90, smoothstep(0.02, 0.85, u_hasCover) * 0.86);
  }

  // Sweeping backlit silk-aurora ribbons gliding BEHIND the thick glass -> iconic stair-stepped optical refraction!
  vec3 warmSilk = mix(vec3(1.12, 0.82, 0.58), acc, 0.44);
  vec3 coolSilk = mix(sec, mix(acc, vec3(0.42, 0.82, 1.12), 0.46), 0.48);

  float ribY1 = 0.56 + sin(qUv.x * 3.1 - t * 0.42 - grooveFlow * 0.22 + u_seed) * 0.16 + cos(qUv.x * 1.8 + t * 0.20) * 0.05;
  float ribY2 = 0.35 + cos(qUv.x * 2.7 + t * 0.36 + grooveFlow * 0.18 - u_seed) * 0.14;
  float band1 = exp(-pow((qUv.y - ribY1) * 5.2, 2.0)) * 0.42 + exp(-pow((qUv.y - ribY1) * 14.5, 2.0)) * 0.38;
  float band2 = exp(-pow((qUv.y - ribY2) * 5.8, 2.0)) * 0.38 + exp(-pow((qUv.y - ribY2) * 15.5, 2.0)) * 0.34;

  // Soft glowing gallery orbs hovering behind the wings
  vec2 orb1 = vec2(0.24 + sin(t * 0.26 + u_seed) * 0.13 - mOff.x * 0.05, 0.64 + cos(t * 0.21) * 0.11);
  vec2 orb2 = vec2(0.76 + cos(t * 0.24 - u_seed) * 0.13 - mOff.x * 0.05, 0.34 + sin(t * 0.25) * 0.12);
  float g1 = exp(-pow(length((qUv - orb1) * vec2(2.6, 3.0)), 2.0));
  float g2 = exp(-pow(length((qUv - orb2) * vec2(2.6, 3.0)), 2.0));

  float lightAmt = u_hasCover > 0.02 ? 0.42 : 0.92;
  ground += warmSilk * (band1 * 0.65 + g1 * 0.58) * lightAmt * (0.76 + sectionLift * 0.44 + beatKick * 0.22);
  ground += coolSilk * (band2 * 0.62 + g2 * 0.55) * lightAmt * (0.74 + sectionLift * 0.40 + beatKick * 0.18);

  return governColor(ground, 0.68 + sectionLift * 0.10);
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 mOff = u_mouse - 0.5;
  float beatKick = u_rhythm.x;
  float snareSnap = u_rhythm.y;
  float subThump = u_rhythm.z;
  float sectionLift = u_director.x;
  float airShimmer = u_director.y;
  float grooveFlow = u_director.z;
  float t = u_time * 0.22 + u_seed * 4.7;

  vec3 pri = governColor(u_primary, 0.18);
  vec3 sec = governColor(u_secondary, 0.48);
  vec3 acc = governColor(u_accent, 0.78);
  vec3 warmChampagne = mix(vec3(1.10, 1.02, 0.92), acc, 0.34);

  // 1. Monumental Thick Smoked-Crystal Glass Pillars (14-18 columns on desktop; 7-10 wide pillars on portrait phone!)
  float ribCount = aspect < 0.92
    ? clamp(floor(u_res.x / 54.0), 7.0, 10.0)
    : clamp(floor(u_res.x / 86.0), 14.0, 18.0);
  float curvedX = uv.x + sin((uv.x - 0.5) * PI) * 0.012;
  float ribCoord = curvedX * ribCount + mOff.x * 0.24;
  float ribId = floor(ribCoord);
  float ribLocal = fract(ribCoord) * 2.0 - 1.0; // -1..+1 across one wide cylindrical crystal pillar
  float ribU = (ribId + 0.5) / ribCount;
  float distFromCenter = abs(ribU - 0.5) * 2.0;

  // Cylindrical optical crystal lens normal & sharp grazing glass Fresnel
  float nx = ribLocal * 0.88;
  float nz = sqrt(max(1.0 - nx * nx, 0.12));
  vec3 ribN = normalize(vec3(nx, 0.0, nz));
  float ribFresnel = 0.04 + 0.96 * pow(clamp(1.0 - nz, 0.0, 1.0), 4.2);
  float cylOffset = sin(ribLocal * 1.50) * 0.56 + ribLocal * 0.44;

  // Smooth live spectrum & outward optical bass wave across the glass wall
  float specAtRib = sampleFluteSpec(ribU);
  float shockFront = (1.0 - clamp(beatKick, 0.0, 1.0)) * 1.08;
  float fluteShock = exp(-pow((distFromCenter - shockFront) * 3.4, 2.0)) * smoothstep(0.08, 0.34, beatKick);
  float slowBreath = 0.5 + 0.5 * sin(ribU * 6.2 - u_time * 0.78 - grooveFlow * 0.35 + u_seed);
  float flutePulse = specAtRib * 0.62 + slowBreath * (0.14 + subThump * 0.10) + fluteShock * 0.26;

  // 2. Authentic Thick-Glass Cylindrical Lens Refraction (stair-steps backlit color & ribbons across pillars!)
  vec2 coverScale = aspect >= 1.0 ? vec2(1.0, 1.0 / aspect) : vec2(aspect, 1.0);
  float coverZoom = 0.86 - beatKick * 0.012 - subThump * 0.008;
  float refractScale = 0.042 + subThump * 0.010 + specAtRib * 0.016 + fluteShock * 0.010;
  // Subtle per-pillar refractive elevation offset so curved light ribbons visibly stair-step like real thick glass!
  float stairY = (fract(sin(ribId * 12.9898) * 43758.5453) - 0.5) * 0.022
               + (specAtRib - 0.10) * (0.014 + beatKick * 0.009) * cos(ribU * 6.28318 + grooveFlow * 0.25);
  float colSampleX = mix(uv.x, ribU, 0.64) + cylOffset * refractScale;
  float colSampleY = uv.y + stairY - cylOffset * 0.012;

  vec3 backlit = sampleFrostedBackdrop(
    vec2(colSampleX, colSampleY),
    coverScale,
    coverZoom,
    mOff,
    pri,
    sec,
    acc,
    t,
    grooveFlow,
    sectionLift,
    beatKick
  );

  // Smoked-crystal Beer-Lambert thickness attenuation: clear luminous backlit core, deep jewel-dark glass edges!
  float glassThickness = mix(0.18, 1.0, pow(clamp(abs(ribLocal), 0.0, 1.0), 2.2));
  vec3 smokedTrans = mix(vec3(1.02, 1.02, 1.04), vec3(0.44, 0.48, 0.58), glassThickness * 0.72);
  vec3 col = backlit * smokedTrans * (0.94 + sectionLift * 0.12 + beatKick * 0.03);

  // 3. Diagonal Sweeping Gallery Skylight (strictly illuminates crystal speculars, NEVER creates flat grey fog!)
  float skyShift = mOff.x * 0.22 + sin(t * 0.26 + grooveFlow * 0.16) * 0.20;
  vec2 beamRot = rot2(-0.46) * (p - vec2(skyShift, 0.14));
  float skylightBroad = exp(-beamRot.x * beamRot.x * (2.6 - sectionLift * 0.30)) * smoothstep(-0.62, 0.68, uv.y);
  float skylightCore = exp(-beamRot.x * beamRot.x * 11.0) * smoothstep(-0.35, 0.72, uv.y);

  // 4. Wet Smoked-Crystal Optical Speculars & Internal Total-Reflection Glass Wall Gleams (ZERO opaque metal haze!)
  vec3 keyDir = normalize(vec3(mOff.x * 1.15 + 0.58 + sin(t * 0.34 + grooveFlow * 0.18) * 0.10, 0.42, 0.68));
  vec3 fillDir = normalize(vec3(-0.74, -0.18, 0.65));
  // Razor-crisp wet-glass shoulder specular hairline (replaces opaque matte metal shading!)
  float ridgeSpec = pow(max(dot(ribN, keyDir), 0.0), 64.0);
  float shoulderSheen = pow(max(dot(ribN, keyDir), 0.0), 18.0) * (0.28 + skylightBroad * 0.72);
  float fillEdgeSpec = pow(max(dot(ribN, fillDir), 0.0), 38.0);
  // Real thick-crystal double-refraction bright sliver right inside both rounded glass edges!
  float innerWallGleam = exp(-pow((abs(ribLocal) - 0.875) / 0.040, 2.0));
  vec3 subtlePrism = 0.56 + 0.44 * cos(vec3(0.0, 2.094, 4.188) + ribLocal * 2.2 + ribU * 3.6 - u_time * 0.28);

  // Backlit-tinted organ swells breathing smoothly up the outer wing glass pillars
  float wingBoost = mix(0.14, 0.86, smoothstep(0.24, 0.76, distFromCenter));
  float colHalfH = 0.10 + clamp(specAtRib * 0.24 + sectionLift * 0.10 + beatKick * 0.08 + fluteShock * 0.06, 0.0, 0.38);
  float colBody = exp(-pow(max(0.0, abs(uv.y - 0.49) - colHalfH * 0.42) / max(colHalfH * 0.78, 0.06), 2.0));
  float rodCore = pow(max(1.0 - abs(ribLocal), 0.0001), 1.8);
  vec3 organTint = mix(backlit * 1.55 + sec * 0.28, mix(acc, warmChampagne, 0.42), 0.40);
  col += organTint * colBody * rodCore * wingBoost * (0.045 + sectionLift * 0.08 + specAtRib * 0.16 + beatKick * 0.10 + fluteShock * 0.12);

  // Compose crisp translucent crystal glints — tinted by backlit color so glass feels genuinely translucent!
  vec3 glintTint = mix(backlit * 1.35 + vec3(0.28), warmChampagne, 0.56);
  col += glintTint * shoulderSheen * (0.045 + sectionLift * 0.03);
  col += mix(warmChampagne, vec3(1.24, 1.20, 1.16), 0.55) * ridgeSpec * (0.12 + skylightBroad * 0.26 + skylightCore * 0.28 + flutePulse * 0.14 + airShimmer * 0.14 + snareSnap * 0.10);
  col += mix(sec, vec3(0.72, 0.92, 1.06), 0.48) * fillEdgeSpec * (0.04 + specAtRib * 0.08 + beatKick * 0.05);
  col += mix(glintTint, subtlePrism, 0.34) * innerWallGleam * (0.075 + skylightBroad * 0.07 + specAtRib * 0.07 + fluteShock * 0.08);
  col += mix(acc, subtlePrism, 0.42) * ribFresnel * (0.05 + sectionLift * 0.06 + fluteShock * 0.07) * (0.45 + skylightBroad * 0.55);

  // 5. Delicate Acid-Etched Micro-Frost Texture (subtle physical sandblasted crystal tactility)
  float frostMicro = (hash12(floor(gl_FragCoord.xy * 0.75) + vec2(ribId * 7.3, 0.0)) - 0.5);
  col += col * frostMicro * 0.036;

  // 6. Deep Smoked-Obsidian Seam Trough + Serene Center Reading Sanctuary!
  float centerScrim = exp(-pow((uv.x - 0.5) * 1.44, 2.0)) * exp(-pow((uv.y - 0.51) * 1.38, 2.0));
  float seamShadow = smoothstep(0.84, 1.0, abs(ribLocal));
  float seamDepth = mix(0.72, 0.42, centerScrim * 0.72);
  col *= 1.0 - seamShadow * seamDepth;

  // Architectural darkroom ceiling & floor grounding
  col *= mix(0.46, 1.0, smoothstep(0.0, 0.20, uv.y));
  col *= mix(0.68, 1.0, smoothstep(1.0, 0.80, uv.y));

  // Seamless velvet center darkroom pocket so active & dimmed lyrics read effortlessly
  col *= mix(1.0, 0.56, centerScrim * 0.76);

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

  // Subtle subwoofer cinema lens breath zoom + restrained beat-reactive optical lens chromatic edge kiss
  float beatP = clamp(u_beat, 0.0, 1.0);
  vec2 fromCenter = uv - 0.5;
  vec2 breathUv = 0.5 + fromCenter * (1.0 - beatP * 0.0055);
  float caAmt = (0.0011 + beatP * 0.0022 + u_transition * 0.0040) * dot(fromCenter, fromCenter);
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

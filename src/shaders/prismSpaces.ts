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
    desc: "深空光学天文台 · 3D 蓝宝石棱镜与七色激光色散剧场",
    hotkey: "1",
  },
  {
    id: "vinyl",
    labelZh: "液态黑胶",
    labelEn: "VINYL",
    desc: "极简 Hi-Fi 听音室 · 180g 缎面黑胶与机械悬臂唱针",
    hotkey: "2",
  },
  {
    id: "nebula",
    labelZh: "声学星海",
    labelEn: "NEBULA",
    desc: "全域油画流体封面 · 光学折射声浪海与景深星尘",
    hotkey: "3",
  },
  {
    id: "monolith",
    labelZh: "长虹诗幕",
    labelEn: "GLASS",
    desc: "极光建筑美术馆 · 天窗光束棱柱与光琴声谱穹顶",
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

  // 1. Pitch-Black Astronomical Optical Observatory Darkroom (ZERO cloned fluid-cover wallpaper!)
  // Precision brass/platinum astrolabe coordinates + parallax micro-starfield + Newtonian 7-band laser dispersion!
  vec2 mParallax = (u_mouse - 0.5) * 0.14;
  vec2 rayD = p - heroScreen;
  float rayDist = length(rayD);

  // Deep nocturnal optical-bench void with delicate radial ambient aura strictly around the suspended crystal
  vec3 bg = mix(vec3(0.005, 0.007, 0.014), pri * 0.24, 0.52);
  float benchGrad = smoothstep(-0.65, 0.55, p.y);
  bg = mix(bg * 0.72, bg + pri * 0.09, benchGrad);
  float crystalGlowBg = exp(-rayDist * rayDist * 2.15);
  bg += mix(pri, sec, 0.46) * crystalGlowBg * (0.20 + sectionLift * 0.14 + beatKick * 0.10);

  // Parallax 2-layer crisp deep-space starfield (responds gently to cursor & mobile gyroscope!)
  vec3 starAccum = vec3(0.0);
  for (int sl = 0; sl < 2; sl++) {
    float scaleS = sl == 0 ? 22.0 : 40.0;
    vec2 sCoord = (p + mParallax * (sl == 0 ? 0.55 : 0.95) + vec2(u_seed * 1.7, float(sl) * 5.3)) * scaleS;
    vec2 cell = floor(sCoord);
    vec2 f = fract(sCoord) - 0.5;
    float rnd = hash12(cell + float(sl) * 31.7);
    if (rnd > 0.86) {
      vec2 jOff = (vec2(hash12(cell * 1.7 + 3.1), hash12(cell * 2.3 + 7.9)) - 0.5) * 0.62;
      float dStar = length(f - jOff);
      float twinkle = 0.52 + 0.48 * sin(u_time * (1.8 + rnd * 2.8) + rnd * 42.0);
      float starCore = exp(-dStar * dStar * (sl == 0 ? 115.0 : 185.0)) * smoothstep(0.86, 0.99, rnd);
      vec3 sTint = mix(vec3(0.82, 0.89, 1.0), mix(acc, vec3(1.0, 0.94, 0.84), 0.5), fract(rnd * 13.7));
      starAccum += sTint * starCore * twinkle * (sl == 0 ? 0.48 : 0.30) * (0.75 + u_treble * 0.45);
    }
  }
  bg += starAccum * smoothstep(0.18, 0.46, rayDist);

  // Precision Optical Observatory Astrolabe Coordinate Rings & Degree Graduations (subtle, razor-sharp!)
  vec2 astroD = rayD - mParallax * 0.16;
  float astroR = length(astroD);
  float astroAng = atan(astroD.y, astroD.x);
  float astroPx = 1.0 / max(u_res.y, 1.0);
  float ringA = exp(-pow((astroR - 0.48) / max(0.0016, astroPx * 1.4), 2.0));
  float ringB = exp(-pow((astroR - 0.68) / max(0.0014, astroPx * 1.2), 2.0));
  float ringC = exp(-pow((astroR - 0.92) / max(0.0012, astroPx * 1.1), 2.0));
  float dialTicks = pow(max(0.0, cos((astroAng - u_time * 0.04) * 36.0)), 28.0)
                  * exp(-pow((astroR - 0.68) / 0.014, 2.0));
  float majorMarks = pow(max(0.0, cos((astroAng + u_time * 0.025) * 6.0)), 48.0)
                   * exp(-pow((astroR - 0.48) / 0.022, 2.0));
  // Delicate cardinal optical alignment crosshairs outside the crystal
  float crossMask = smoothstep(0.32, 0.46, astroR) * smoothstep(1.05, 0.56, astroR);
  float crossH = exp(-pow(astroD.y / max(0.0012, astroPx * 1.2), 2.0)) * crossMask;
  float crossV = exp(-pow(astroD.x / max(0.0012, astroPx * 1.2), 2.0)) * crossMask;
  float astroSweep = 0.48 + 0.52 * cos(astroAng * 2.0 - u_time * 0.45 + mParallax.x * 6.0);
  vec3 astroCol = mix(vec3(0.68, 0.78, 0.94), mix(acc, vec3(1.0, 0.93, 0.80), 0.45), 0.52);
  bg += astroCol * (ringA * 0.14 + ringB * 0.10 + ringC * 0.055 + dialTicks * 0.22 + majorMarks * 0.26 + (crossH + crossV) * 0.07)
      * astroSweep * (0.65 + sectionLift * 0.35 + beatKick * 0.24);

  // Subtle caustic reflection strictly near the crystal silhouette
  float caust = opticalCaustics(p * 1.75 + mParallax * 0.8, u_time * 0.40 + grooveFlow * 0.20);
  float caustMask = exp(-rayDist * rayDist * 2.6);
  bg += mix(sec, acc, 0.58) * caust * caustMask * (0.06 + sectionLift * 0.09 + beatKick * 0.08);

  // (1a) Collimated White-Gold Incident Optical Laser Beam entering the crystal from upper-left!
  vec2 inDir = normalize(vec2(1.0, -0.30 - mParallax.y * 0.35));
  vec2 inNorm = vec2(-inDir.y, inDir.x);
  float inAlong = dot(rayD, -inDir);
  float inPerp = dot(rayD, inNorm);
  float inMask = smoothstep(-0.02, 0.16, inAlong) * exp(-max(0.0, inAlong) * 0.45);
  float inCore = exp(-pow(inPerp / (0.0045 + inAlong * 0.0055), 2.0));
  float inMid = exp(-pow(inPerp / (0.018 + inAlong * 0.014), 2.0)) * 0.36;
  float inHalo = exp(-pow(inPerp / (0.090 + inAlong * 0.048), 2.0)) * 0.14;
  vec3 inBeamCol = mix(vec3(1.14, 1.09, 1.02), acc, 0.20);
  bg += inBeamCol * (inCore * 0.82 + inMid + inHalo) * inMask * (0.72 + sectionLift * 0.32 + beatKick * 0.24);

  // (1b) Newtonian 7-Band Physical Spectral Prism Dispersion Fan slicing across the dark observatory!
  float fanSide = smoothstep(-0.04, 0.14, rayD.x);
  float fanOut = max(0.0, rayD.x);
  float fanReach = fanSide * exp(-fanOut * (0.58 - sectionLift * 0.14));
  float fanLive = sampleSpecSoft(clamp(uv.x, 0.02, 0.98));
  vec3 prismRibbons = vec3(0.0);
  for (int bIdx = 0; bIdx < 7; bIdx++) {
    float fb = float(bIdx) / 6.0;
    float spreadAng = mix(0.36, -0.46, fb) + (u_mouse.y - 0.5) * 0.16;
    float waveBend = sin(fanOut * (3.6 + fb * 1.4) - u_time * (0.85 + fb * 0.14) - grooveFlow * 0.38 + fb * 1.2)
                   * (0.012 + fanLive * 0.024 + beatKick * 0.014) * smoothstep(0.0, 0.28, fanOut);
    float targetY = spreadAng * fanOut + waveBend;
    float dBand = rayD.y - targetY;
    float bandW = 0.010 + fanOut * (0.042 + sectionLift * 0.018);
    float coreB = exp(-pow(dBand / (bandW * 0.36), 2.0));
    float veilB = exp(-pow(dBand / (bandW * 1.75), 2.0)) * 0.30;
    // Authentic rainbow optical prism order: ruby -> orange -> gold -> emerald -> cyan -> cobalt -> violet
    vec3 rawSpec = 0.52 + 0.48 * cos(vec3(0.0, 2.094, 4.188) + fb * 5.15);
    vec3 bandCol = governColor(mix(rawSpec, acc, 0.18), 0.92);
    prismRibbons += bandCol * (coreB * 0.36 + veilB * 0.28);
  }
  bg += prismRibbons * fanReach * (0.52 + sectionLift * 0.42 + fanLive * 0.34 + beatKick * 0.26 + snareSnap * 0.16);

  // Subtle beat-triggered prismatic acoustic pressure ring radiating outward from the crystal
  float shockR = 0.26 + (1.0 - clamp(beatKick, 0.0, 1.0)) * 0.60;
  float shockEnv = smoothstep(0.08, 0.32, beatKick) * exp(-rayDist * 1.65);
  float sR = exp(-pow((rayDist - (shockR + 0.012)) * 28.0, 2.0));
  float sG = exp(-pow((rayDist -  shockR         ) * 32.0, 2.0));
  float sB = exp(-pow((rayDist - (shockR - 0.012)) * 28.0, 2.0));
  bg += vec3(sR, sG, sB) * mix(acc, vec3(1.10, 1.08, 1.06), 0.38) * shockEnv * 0.18;

  // Keep left editorial pocket dark & calm so lyrics sit with razor-sharp contrast
  float leftPocket = (1.0 - u_centerMix) * exp(-pow((uv.x - 0.28) * 2.0, 2.0)) * exp(-pow((uv.y - 0.52) * 1.55, 2.0));
  bg *= mix(1.0, 0.66, leftPocket);
  bg = governColor(bg, 0.42 + sectionLift * 0.08 + beatKick * 0.04);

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
// SPACE 2: LIQUID VINYL 8.0 — B&O Architectural Hi-Fi Listening Room
//          Clean Satin-Obsidian 180g Audiophile LP × Large Crisp Spinning Cover Label
//          × Physical Brushed-Titanium Tonearm & Ruby Stylus × Zero Neon Ring Clutter
//          Portrait Mobile: Iconic Near-Top-Down Showcase Angle (Never Squashed!)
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

// Clean architectural Hi-Fi listening room reflection (warm gallery softboxes, ZERO smeared wallpaper!)
vec3 sampleListeningRoomEnv(vec3 dir, vec3 pri, vec3 sec, vec3 acc, float sectionLift) {
  float gy = smoothstep(-0.35, 0.90, dir.y);
  vec3 env = mix(vec3(0.016, 0.017, 0.022), pri * 0.34, 0.45);
  env = mix(env, mix(vec3(0.06, 0.065, 0.08), sec * 0.32, 0.42), gy);

  // Clean overhead studio softbox strips for razor-crisp satin speculars on brushed metal & vinyl
  float strip1 = exp(-pow(dir.x * 0.72 - dir.y * 0.69 + 0.14, 2.0) * 95.0) * smoothstep(-0.1, 0.85, dir.z);
  float strip2 = exp(-pow(dir.x * 0.45 + dir.y * 0.89 - 0.52, 2.0) * 115.0);
  vec3 warmLamp = mix(vec3(1.06, 0.99, 0.90), acc, 0.24);
  env += warmLamp * strip1 * (0.62 + sectionLift * 0.20);
  env += mix(vec3(0.76, 0.86, 0.98), acc, 0.35) * strip2 * 0.36;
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
  float sectionLift = u_director.x;
  float airShimmer = u_director.y;

  float playSmooth = u_playState.x;
  float vinylAngle = u_playState.y;
  float songProgress = u_playState.z;

  vec3 pri = governColor(u_primary, 0.20);
  vec3 sec = governColor(u_secondary, 0.48);
  vec3 acc = governColor(u_accent, 0.78);
  vec3 warmGold = mix(vec3(0.96, 0.87, 0.72), acc, 0.32);

  float portraitMix = smoothstep(0.92, 0.70, aspect);

  // 1. Adaptive Architectural Turntable Camera
  // Desktop: sculpted 22-deg B&O Hi-Fi elevation; Portrait Mobile: iconic clean near-top-down 8-deg showcase (round, NOT squashed!)
  vec3 ro = mix(
    vec3(mOff.x * 0.26, 0.68 - mOff.y * 0.18, 3.32),
    vec3(mOff.x * 0.20, 0.26 - mOff.y * 0.16, 3.65),
    portraitMix
  );
  vec3 lookAt = vec3(0.0, mix(-0.02, 0.04, portraitMix), 0.0);
  vec3 camF = normalize(lookAt - ro);
  vec3 camR = normalize(cross(camF, vec3(0.0, 1.0, 0.0)));
  vec3 camU = cross(camR, camF);
  vec3 rd = normalize(camF * 1.76 + camR * p.x + camU * p.y);

  // Framing: left editorial stage on desktop, dead-center upper showcase on portrait phone (with generous top & bottom clearance!)
  float edCenterX = -0.495 * aspect;
  float edDiscR = clamp(0.415 * aspect, 0.56, 0.76);
  float portraitDiscR = clamp(aspect * 0.76, 0.35, 0.62);
  vec3 discCenter = vec3(
    mix(edCenterX, 0.0, max(u_centerMix, portraitMix)),
    mix(0.01, 0.44, portraitMix) + sin(t * 0.85) * 0.006,
    0.0
  );
  float baseDiscR = mix(edDiscR, 0.90, u_centerMix);
  float discR = mix(baseDiscR, portraitDiscR, portraitMix) * (1.0 + beatKick * 0.009 + subThump * 0.006);
  // Generous crisp circular artwork center label (49% radius on mobile so cover art pops like an iconic physical LP!)
  float labelR = discR * mix(0.44, 0.49, portraitMix);
  float halfThick = mix(0.018, 0.012, portraitMix);

  // Disc orientation: tilted toward camera so on portrait mobile it looks like a crisp luxury round vinyl disc,
  // with subtle physical tilt response to mouse/gyroscope!
  float discTiltBack = mix(0.32, 0.06, portraitMix) + mOff.y * 0.14;
  float discRollX = mix(0.06, 0.0, max(u_centerMix, portraitMix)) + mOff.x * 0.15;
  vec3 discN = normalize(vec3(discRollX, sin(discTiltBack), cos(discTiltBack)));
  vec3 discU = normalize(cross(vec3(0.0, 1.0, 0.0), discN));
  vec3 discV = cross(discN, discU);
  vec3 topCenter = discCenter + discN * halfThick;
  vec3 botCenter = discCenter - discN * halfThick;

  // 2. Architectural Hi-Fi Listening Room Darkroom Backdrop (ZERO cloned swirled cover!)
  // Anodized dark slate / smoked walnut acoustic wall with subtle vertical architectural slats & warm gallery spotlight!
  vec3 roomBase = mix(vec3(0.014, 0.015, 0.020), pri * 0.24, 0.44);
  float slatWave = sin(uv.x * (aspect < 0.92 ? 64.0 : 128.0)) * 0.5 + 0.5;
  float microGrain = (hash12(floor(gl_FragCoord.xy * 0.5)) - 0.5) * 0.012;
  vec3 col = roomBase * (0.94 + slatWave * 0.07) + microGrain;

  // Soft overhead museum spotlight cone illuminating the vinyl plinth (tinted subtly by album dominant palette)
  vec2 discScreen2D = vec2(mix(-0.24 * aspect, 0.0, max(u_centerMix, portraitMix)), mix(0.0, 0.23, portraitMix));
  vec2 dSpot = p - discScreen2D;
  float spotRadial = exp(-dot(dSpot, dSpot) * mix(1.45, 2.25, portraitMix));
  vec2 coneOrigin = vec2(discScreen2D.x + 0.10 + mOff.x * 0.06, 0.85);
  vec2 toCone = p - coneOrigin;
  float coneAng = atan(toCone.x, -toCone.y);
  float coneBeam = exp(-coneAng * coneAng * 4.8) * smoothstep(-0.65, 0.65, p.y);
  vec3 spotTint = mix(mix(pri * 1.4, sec * 0.72, 0.55), warmGold * 0.55, 0.28);
  col += spotTint * spotRadial * (0.34 + sectionLift * 0.14 + beatKick * 0.08);
  col += mix(warmGold, acc, 0.35) * coneBeam * (0.065 + sectionLift * 0.045);

  // Subtle dark plinth pedestal shadow directly behind the floating vinyl disc
  float plinthShadow = exp(-pow(max(length((dSpot - vec2(0.0, -0.025)) / vec2(mix(0.42, 0.34, portraitMix), mix(0.38, 0.33, portraitMix))), 0.0001), 2.2));
  col *= 1.0 - plinthShadow * 0.58;

  // Calm right-side reading depth on desktop editorial mode
  float rightPocket = (1.0 - max(u_centerMix, portraitMix)) * exp(-pow((uv.x - 0.73) * 1.85, 2.0)) * exp(-pow((uv.y - 0.52) * 1.58, 2.0));
  col *= mix(1.0, 0.66, rightPocket);

  // 3. Analytical 3D Satin-Obsidian 180g Vinyl Platter + Whisper-Refined Rim Spectrum
  float denom = dot(rd, discN);
  float vinylDepth = 999.0;
  float activeGrooveR = mix(discR * 0.90, labelR * 1.14, clamp(songProgress, 0.0, 1.0));
  // Physical cartridge lands smoothly on the right-lower quadrant of the spinning record (classic turntable geometry!)
  float contactAng = mix(-0.32, -0.68, clamp(songProgress, 0.0, 1.0));
  vec3 stylusPos = topCenter + (discU * cos(contactAng) + discV * sin(contactAng)) * activeGrooveR;
  vec3 armPivotPos = topCenter + discU * (discR * 1.08) + discV * (discR * 0.78) + discN * 0.055;
  // Slightly lift stylus off the groove when paused!
  vec3 activeStylusPos = stylusPos + discN * (0.012 + (1.0 - playSmooth) * 0.045);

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

      float pxWorld = tTop / (1.76 * max(u_res.y, 1.0));
      float aaW = max(pxWorld * 1.65, 0.0022);

      // (3a) Single Ultra-Refined Hairline Acoustic Aura hugging the platter bezel (NO ugly thick white rings!)
      if (rTop > discR * 0.985 && rTop < discR * 1.24) {
        float polarU = fract(angTop / (2.0 * PI) + 0.5 + t * 0.015);
        float pSpec = sampleVinylSpecSoft(polarU);
        float rimDist = max(rTop - discR, 0.0001);
        float rimGlow = exp(-pow(rimDist / (0.022 + pSpec * 0.030 + beatKick * 0.018), 1.6));
        float hairR = discR * 1.028 + pSpec * (0.026 + beatKick * 0.016);
        float hairLine = exp(-pow((rTop - hairR) / max(0.0026, pxWorld * 1.4), 2.0));
        vec3 rimTint = mix(sec, acc, 0.55 + pSpec * 0.35);
        col += rimTint * rimGlow * (0.16 + sectionLift * 0.10 + beatKick * 0.14);
        col += mix(rimTint, warmGold, 0.42) * hairLine * (0.28 + pSpec * 0.46 + beatKick * 0.28);
      }

      // (3b) Machined Anodized Platter Bevel Edge
      float topMask = smoothstep(discR + aaW, discR - aaW, rTop);
      float botMask = smoothstep(discR + aaW, discR - aaW, rBot);
      float rimEdgeMask = clamp(botMask - topMask, 0.0, 1.0);
      if (rimEdgeMask > 0.005) {
        vec2 edgeDir = localBot / max(rBot, 0.001);
        vec3 edgeN = normalize(discU * edgeDir.x + discV * edgeDir.y + discN * 0.22);
        float edgeSpec = pow(max(dot(edgeN, normalize(vec3(0.45, 0.62, 0.64))), 0.0), 22.0);
        float strobe = pow(max(0.0, cos((angTop - vinylAngle) * 48.0)), 18.0);
        vec3 rimMetal = vec3(0.06, 0.065, 0.08) + warmGold * (edgeSpec * 0.48 + strobe * 0.16);
        col = mix(col, rimMetal, rimEdgeMask * 0.96);
        vinylDepth = min(vinylDepth, tBot);
      }

      // (3c) 180g Audiophile Satin-Obsidian Vinyl Surface + Crisp Spinning Album Label!
      if (topMask > 0.005) {
        vinylDepth = min(vinylDepth, tTop);
        float grooveZone = smoothstep(labelR - 0.005, labelR + 0.008, rTop);
        float normR = clamp((rTop - labelR) / max(discR - labelR, 0.001), 0.0, 1.0);

        // Ultra-crisp physical LP lathe micro-grooves + 3 glossy track-separator bands + lead-out deadwax
        float bandGap = exp(-pow((normR - 0.28) * 78.0, 2.0))
                      + exp(-pow((normR - 0.59) * 78.0, 2.0))
                      + exp(-pow((normR - 0.84) * 78.0, 2.0));
        float leadOut = smoothstep(0.09, 0.0, normR);
        float microGroove = sin(normR * 320.0 + sin(angTop * 2.0 - vinylAngle * 2.0) * 0.35)
                          * (1.0 - clamp(bandGap + leadOut, 0.0, 1.0)) * grooveZone;
        float fineGroove = sin(normR * 640.0) * 0.35 * (1.0 - clamp(bandGap + leadOut, 0.0, 1.0)) * grooveZone;

        vec2 rad2 = localTop / max(rTop, 0.001);
        vec2 tan2 = vec2(-rad2.y, rad2.x);
        float grooveSlope = (microGroove * 0.026 + fineGroove * 0.012);
        vec3 surfN = normalize(discN + (discU * rad2.x + discV * rad2.y) * grooveSlope);

        float ndotv = clamp(dot(surfN, -rd), 0.0, 1.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);

        // Authentic Physical Two-Lobed Satin Vinyl Bowtie Reflection (Ward/Kajiya-Kay anisotropic sheen!)
        vec3 worldTan = normalize(discU * tan2.x + discV * tan2.y);
        vec3 keyLight = normalize(vec3(0.42 + mOff.x * 0.65, 0.58 - mOff.y * 0.45, 0.72));
        vec3 halfVec = normalize(keyLight - rd);
        float tDotH = dot(worldTan, halfVec);
        float bowtieBroad = pow(max(0.0, 1.0 - abs(tDotH)), 9.0);
        float bowtieCrisp = pow(max(0.0, 1.0 - abs(tDotH)), 32.0);
        // Subtle secondary perpendicular micro-diffraction rainbow whisper along the grooves
        vec3 worldRad = normalize(discU * rad2.x + discV * rad2.y);
        float rDotH = dot(worldRad, halfVec);
        float diffLobe = pow(max(0.0, 1.0 - abs(rDotH)), 18.0);
        vec3 diffIridescence = 0.54 + 0.46 * cos(vec3(0.0, 2.094, 4.188) + normR * 8.0 + angTop * 2.0);

        // Deep luxury jet-black 180g satin PVC base (rich black, NEVER chalky grey!)
        vec3 vinylCol = vec3(0.018, 0.019, 0.024) + pri * 0.035;
        // Crisp groove tonal contrast
        vinylCol += vec3(0.016, 0.017, 0.022) * (microGroove * 0.5 + 0.5) * grooveZone;
        // Satin warm bowtie reflection + subtle room bounce
        vec3 envBounce = sampleListeningRoomEnv(reflect(rd, surfN), pri, sec, acc, sectionLift);
        vinylCol = mix(vinylCol, envBounce * 0.55, clamp(fresnel * 0.48 + 0.05, 0.0, 0.55));
        vinylCol += mix(vec3(0.92, 0.90, 0.87), warmGold, 0.34) * bowtieBroad * (0.20 + microGroove * 0.045);
        vinylCol += mix(vec3(1.08, 1.05, 1.00), acc, 0.22) * bowtieCrisp * (0.24 + snareSnap * 0.08);
        vinylCol += diffIridescence * diffLobe * (0.045 + microGroove * 0.025 + sectionLift * 0.035);
        // Glossy track-gap sheen
        vinylCol += vec3(0.10, 0.105, 0.12) * clamp(bandGap, 0.0, 1.0) * (0.45 + bowtieBroad);

        // Ultra-delicate hairline glowing active-track ring where the stylus reads
        float activeRing = exp(-pow((rTop - activeGrooveR) / max(0.0028, aaW * 1.4), 2.0));
        vinylCol += mix(acc, warmGold, 0.45) * activeRing * (0.28 + beatKick * 0.22 + playSmooth * 0.16);

        // Soft cast shadow of the metallic tonearm on the spinning vinyl
        vec2 armShadowSeg = raySegmentDist(hitTop + discN * 0.002, normalize(vec3(0.22, 0.35, 0.90)), armPivotPos, activeStylusPos);
        float armShadow = smoothstep(0.012, 0.048, armShadowSeg.x);
        vinylCol *= mix(0.54, 1.0, armShadow);

        // Center Spinning High-Resolution Circular Album Artwork Label (crystal-clear, rich contrast!)
        vec2 spinUv = rot2(-vinylAngle) * (localTop / (labelR * 2.0)) + 0.5;
        vec3 labelCol;
        if (u_hasCover > 0.02) {
          vec3 covRaw = sampleCoverFast(spinUv);
          labelCol = governColor(boostVibrance(covRaw, 1.18), 0.84);
        } else {
          float med = 0.5 + 0.5 * sin(spinUv.x * 3.5 + spinUv.y * 3.0);
          labelCol = mix(pri * 0.95, mix(sec, warmGold, 0.45) * 0.65, med);
        }
        // Subtle matte paper label inner print ring + gentle satin varnish catchlight
        float labelPrintRing = exp(-pow((rTop - labelR * 0.89) / max(0.0022, aaW * 1.1), 2.0));
        labelCol += vec3(0.95, 0.93, 0.88) * labelPrintRing * 0.22;
        float labelSheen = pow(max(dot(discN, halfVec), 0.0), 42.0) * 0.18;
        labelCol += vec3(1.0, 0.98, 0.95) * labelSheen;

        vec3 discSurfCol = mix(labelCol, vinylCol, grooveZone);

        // Precision chamfered anodized titanium bevels (label collar + outer record edge)
        float labelRim = exp(-pow((rTop - labelR) / max(0.0032, aaW * 1.3), 2.0));
        float outerRim = exp(-pow((rTop - (discR - 0.005)) / max(0.0055, aaW * 1.6), 2.0));
        discSurfCol += mix(warmGold, vec3(1.05, 1.03, 1.0), 0.48) * labelRim * 0.34;
        discSurfCol += mix(vec3(0.86, 0.88, 0.92), acc, 0.24) * outerRim * (0.28 + fresnel * 0.32);

        // Machined Brushed-Aluminum Center Spindle Cap (clean & iconic!)
        float spindleOuter = smoothstep(labelR * 0.145 + aaW, labelR * 0.145 - aaW, rTop);
        float spindleRing = exp(-pow((rTop - labelR * 0.145) / max(0.0026, aaW * 1.2), 2.0));
        float spindleHole = smoothstep(labelR * 0.068 + aaW, labelR * 0.068 - aaW, rTop);
        vec3 spindleMetal = mix(vec3(0.14, 0.15, 0.18), vec3(0.76, 0.78, 0.82), 0.4 + 0.6 * max(0.0, dot(vec2(rad2.x, rad2.y), vec2(0.6, 0.8))));
        spindleMetal = mix(spindleMetal, vec3(0.02, 0.02, 0.03), spindleHole);
        discSurfCol = mix(discSurfCol, spindleMetal, spindleOuter) + vec3(0.85, 0.83, 0.80) * spindleRing * 0.30;

        col = mix(col, discSurfCol, topMask * 0.99);
      }
    }
  }

  // 4. Precision Brushed-Titanium Mechanical Tonearm + Gimbal Base + Glowing Ruby Stylus!
  vec3 toPivot = armPivotPos - ro;
  float tPivot = dot(toPivot, rd);
  if (tPivot > 0.1) {
    float pxP = tPivot / (1.76 * max(u_res.y, 1.0));
    float dPivot = length(toPivot - rd * tPivot);
    float baseR = discR * 0.145;
    float baseMask = smoothstep(baseR + pxP * 1.6, baseR - pxP * 1.6, dPivot);
    if (baseMask > 0.005) {
      float ringP = exp(-pow((dPivot - baseR * 0.82) / max(0.004, pxP * 1.6), 2.0));
      float innerCap = smoothstep(baseR * 0.48 + pxP, baseR * 0.48 - pxP, dPivot);
      vec3 hubCol = mix(vec3(0.09, 0.095, 0.115), vec3(0.32, 0.34, 0.38), innerCap * 0.75) + warmGold * ringP * 0.42;
      col = mix(col, hubCol, baseMask * 0.96);
    }
  }

  // Sleek cylindrical metallic tonearm wand from gimbal hub -> counterweight -> headshell cartridge
  vec3 counterWeightPos = armPivotPos + normalize(armPivotPos - activeStylusPos) * (discR * 0.19);
  vec2 armSeg = raySegmentDist(ro, rd, counterWeightPos, activeStylusPos);
  float dArm = armSeg.x;
  float armT = armSeg.y;
  float armR = mix(0.0115, 0.0072, smoothstep(0.15, 0.85, armT)) * (discR / 0.62);
  float isHeadshell = smoothstep(0.86, 0.92, armT);
  float isCounter = 1.0 - smoothstep(0.08, 0.16, armT);
  float tubeR = armR + isHeadshell * 0.0095 * (discR / 0.62) + isCounter * 0.011 * (discR / 0.62);
  float armPx = max(0.0024, 3.3 / (1.76 * max(u_res.y, 1.0)) * 1.6);
  float armMask = smoothstep(tubeR + armPx, tubeR - armPx, dArm);
  if (armMask > 0.005) {
    float cylHighlight = pow(max(0.0, 1.0 - dArm / max(tubeR, 0.001)), 1.6);
    vec3 wandCol = mix(vec3(0.16, 0.17, 0.20), vec3(0.84, 0.83, 0.80), cylHighlight * 0.82);
    vec3 shellCol = mix(vec3(0.05, 0.055, 0.07), warmGold * 0.82, cylHighlight * 0.55);
    vec3 finalArmCol = mix(wandCol, shellCol, max(isHeadshell, isCounter * 0.8));
    col = mix(col, finalArmCol, armMask * 0.98);
  }

  // Crisp glowing ruby/accent optical tracking LED on the cartridge tip (pulses subtly with beats!)
  vec3 toTip = activeStylusPos - ro;
  float tTip = dot(toTip, rd);
  if (tTip > 0.1) {
    float dTip = length(toTip - rd * tTip);
    float tipCore = exp(-pow(dTip / (0.008 * (discR / 0.62)), 2.0));
    float tipHalo = exp(-pow(dTip / (0.036 * (discR / 0.62)), 2.0)) * 0.34;
    vec3 stylusLed = mix(acc, vec3(1.0, 0.42, 0.36), 0.35);
    col += stylusLed * (tipCore * 0.92 + tipHalo) * (0.40 + playSmooth * 0.60 + beatKick * 0.36 + airShimmer * 0.20);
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
// SPACE 4: KINETIC MONOLITH 9.0 — James Turrell × Architectural Light Cathedral
//          Monumental Perspective Basalt Monolith Fins × Overhead Skylight Oculus
//          × Pure Chromatic Light-Field Washes × Vertical Crystal Spectrum Organ
//          ZERO Cloned Swirled Cover Wallpaper — 6x Lighter GPU Fragment Cost!
// ============================================================================
export const KINETIC_MONOLITH_FRAG = `${SHARED_GLSL_HEADER}

float sampleFluteSpec(float x) {
  return sampleSpec(x - 0.022) * 0.24 + sampleSpec(x) * 0.52 + sampleSpec(x + 0.022) * 0.24;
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
  float t = u_time * 0.28 + grooveFlow * 0.08 + u_seed * 4.1;

  vec3 pri = governColor(u_primary, 0.22);
  vec3 sec = governColor(u_secondary, 0.56);
  vec3 acc = governColor(u_accent, 0.84);

  // Extract pure chromatic accent anchors from album art (NOT blurred image wallpaper!)
  vec3 fieldWarm = mix(vec3(0.98, 0.62, 0.36), acc, 0.68);
  vec3 fieldCool = mix(vec3(0.24, 0.58, 0.96), sec, 0.72);
  if (u_hasCover > 0.05) {
    vec3 anchorL = governColor(boostVibrance(sampleCoverFast(vec2(0.26, 0.48)), 1.38), 0.76);
    vec3 anchorR = governColor(boostVibrance(sampleCoverFast(vec2(0.74, 0.52)), 1.38), 0.76);
    fieldWarm = mix(fieldWarm, anchorL, smoothstep(0.05, 0.85, u_hasCover) * 0.55);
    fieldCool = mix(fieldCool, anchorR, smoothstep(0.05, 0.85, u_hasCover) * 0.55);
  }

  // 1. Perspective Architectural Chamber Coordinates (subtle parallax depth on mouse & gyroscope!)
  vec2 vp = vec2(0.5 + mOff.x * 0.055, 0.50 - mOff.y * 0.040);
  vec2 dp = uv - vp;
  float dx = abs(dp.x);
  float isPortrait = smoothstep(0.92, 0.72, aspect);

  // Stepped Brutalist Cathedral Colonnade (perspective-compressed columns toward center sanctuary!)
  float colSpan = mix(9.5, 5.5, isPortrait);
  float perspX = sign(dp.x) * pow(max(dx * 2.0, 0.0001), 0.82) * colSpan;
  float colId = floor(perspX);
  float colF = fract(perspX) * 2.0 - 1.0;
  float colCenterU = clamp(0.5 + sign(dp.x) * pow(max((abs(colId) + 0.5) / colSpan, 0.0001), 1.22) * 0.5, 0.02, 0.98);
  float wingDepth = smoothstep(0.08, 0.88, dx * 2.0);

  // 2. Deep Basalt Cathedral Ground + Turrell Chromatic Color-Field Glow
  vec3 col = mix(vec3(0.007, 0.009, 0.016), pri * 0.22, 0.55);

  // Overhead Architectural Skylight Oculus / Rectangular Light-Aperture (James Turrell Skyspace!)
  vec2 oculusPos = vec2(0.5 + mOff.x * 0.045, mix(0.87, 0.84, isPortrait));
  vec2 oculusHalf = vec2(mix(0.24, 0.30, isPortrait), 0.042);
  vec2 qOc = abs(uv - oculusPos) - oculusHalf;
  float dOc = length(max(qOc, 0.0)) + min(max(qOc.x, qOc.y), 0.0);
  float oculusInner = smoothstep(0.012, -0.006, dOc);
  float oculusHalo = exp(-max(dOc, 0.0) * 14.0);
  float oculusRim = exp(-pow(dOc / 0.006, 2.0));
  vec3 skyAura = mix(fieldCool, fieldWarm, 0.5 + 0.5 * sin(t * 0.35 + uv.x * 2.4));
  col += skyAura * oculusInner * (0.28 + sectionLift * 0.16 + beatKick * 0.08);
  col += mix(skyAura, vec3(1.04, 1.02, 0.98), 0.35) * oculusRim * (0.26 + airShimmer * 0.16);
  col += skyAura * oculusHalo * (0.16 + sectionLift * 0.12);

  // Diagonal Volumetric Skylight Shafts piercing down from the oculus across the gallery pillars
  float shaftTilt = -0.34 + mOff.x * 0.24 + sin(t * 0.24) * 0.06;
  vec2 shaftP = rot2(shaftTilt) * (p - vec2(mOff.x * 0.12, 0.38));
  float mainShaft = exp(-shaftP.x * shaftP.x * (5.2 - sectionLift * 0.9)) * smoothstep(-0.55, 0.45, p.y);
  float twinShaft = exp(-pow((shaftP.x - 0.36) * 6.8, 2.0)) * smoothstep(-0.60, 0.50, p.y) * 0.55;
  float subShaft = exp(-pow((shaftP.x + 0.34) * 7.2, 2.0)) * smoothstep(-0.60, 0.50, p.y) * 0.48;
  col += mix(fieldWarm, vec3(1.06, 1.02, 0.96), 0.32) * mainShaft * (0.12 + sectionLift * 0.10 + beatKick * 0.06);
  col += fieldCool * (twinShaft + subShaft) * (0.10 + sectionLift * 0.08);

  // 3. Monumental Perspective Basalt & Crystal Light-Organ Columns!
  float specAtCol = sampleFluteSpec(colCenterU);
  float shockFront = (1.0 - clamp(beatKick, 0.0, 1.0)) * 1.05;
  float colShock = exp(-pow((dx * 2.0 - shockFront) * 3.8, 2.0)) * smoothstep(0.08, 0.32, beatKick);

  float finEdge = smoothstep(0.84, 1.0, abs(colF));
  float finBevel = exp(-pow((abs(colF) - 0.85) / 0.055, 2.0));
  float finFaceShade = mix(0.68, 1.08, 0.5 + 0.5 * colF * sign(dp.x + 0.0001));
  float pillarMask = smoothstep(0.14, 0.34, dx * 2.0);

  // Floor-to-ceiling vertical crystal light-organ bars nestled inside outer monolith grooves!
  float organHeight = 0.14 + clamp(specAtCol * 0.42 + subThump * 0.12 + beatKick * 0.12 + colShock * 0.10, 0.0, 0.64);
  float organVert = exp(-pow(max(0.0, abs(uv.y - 0.48) - organHeight * 0.44) / max(organHeight * 0.42, 0.06), 2.2));
  float organSlit = exp(-pow(colF / 0.24, 2.0));
  vec3 organGrad = mix(fieldCool, fieldWarm, clamp(uv.y * 1.15 - 0.08 + sin(colCenterU * 4.0 - t * 0.5) * 0.22, 0.0, 1.0));
  vec3 organCore = mix(organGrad, vec3(1.12, 1.10, 1.06), 0.36);

  col *= mix(1.0, finFaceShade, pillarMask * 0.55);
  col *= 1.0 - finEdge * pillarMask * 0.72;
  col += organCore * organSlit * organVert * wingDepth * (0.28 + specAtCol * 0.62 + beatKick * 0.30 + colShock * 0.26);
  col += organGrad * exp(-pow(colF / 0.72, 2.0)) * organVert * wingDepth * (0.09 + specAtCol * 0.18 + sectionLift * 0.10);

  // Crisp illuminated architectural glass bevel catchlights driven by skylight & mouse/gyro tilt
  float bevelSweep = exp(-pow((uv.y - (0.56 + sin(colId * 0.9 + t * 0.45 + mOff.x * 2.5) * 0.18)) * 3.0, 2.0));
  vec3 bevelCol = mix(skyAura, vec3(1.10, 1.07, 1.02), 0.52);
  col += bevelCol * finBevel * pillarMask * (0.08 + bevelSweep * 0.18 + mainShaft * 0.34 + snareSnap * 0.14 + colShock * 0.16);

  // 4. Polished Obsidian Gallery Floor Mirror Reflection (bottom 22% of space)
  float floorMask = smoothstep(0.24, 0.02, uv.y);
  float floorHorizonLine = exp(-pow((uv.y - 0.19) / 0.0025, 2.0)) * smoothstep(0.0, 0.18, uv.x) * smoothstep(1.0, 0.82, uv.x);
  vec3 floorBounce = mix(fieldCool, fieldWarm, 0.5 + 0.5 * sin(uv.x * 3.2 + t * 0.4)) * exp(-pow((uv.x - 0.5) * 1.8, 2.0));
  col += floorBounce * floorMask * (0.08 + beatKick * 0.08 + sectionLift * 0.06);
  col += mix(skyAura, vec3(1.08, 1.05, 1.00), 0.45) * floorHorizonLine * (0.16 + specAtCol * 0.24 + beatKick * 0.18);

  // Subtle architectural stone micro-texture
  float stoneGrain = (hash12(floor(gl_FragCoord.xy * 0.75)) - 0.5) * 0.016;
  col += stoneGrain;

  // Serene pitch-velvet center reading pocket behind Optical Poetry lyrics
  float centerSanctuary = exp(-pow((uv.x - 0.5) * 1.72, 2.0)) * exp(-pow((uv.y - 0.50) * 1.55, 2.0));
  col *= mix(1.0, 0.62, centerSanctuary * 0.72);
  col *= mix(0.55, 1.0, smoothstep(0.0, 0.14, uv.y));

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

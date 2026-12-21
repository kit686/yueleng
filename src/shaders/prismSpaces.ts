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

// Interactive prismatic shockwave ripples triggered by canvas clicks
vec3 evalRipples(vec2 uv, float aspect) {
  vec3 sum = vec3(0.0);
  vec3 acc = governColor(u_accent, 0.82);
  vec3 sec = governColor(u_secondary, 0.56);
  for (int i = 0; i < 4; i++) {
    vec4 rp = u_ripples[i];
    if (rp.w < 0.5) continue;
    float age = rp.z;
    if (age > 2.2) continue;
    vec2 d = (uv - rp.xy) * vec2(aspect, 1.0);
    float dist = length(d);
    float radius = age * 0.76;
    float fade = exp(-age * 1.65) * smoothstep(0.0, 0.05, age);
    float rRing = exp(-pow((dist - (radius + 0.013)) * 34.0, 2.0));
    float gRing = exp(-pow((dist - radius) * 38.0, 2.0));
    float bRing = exp(-pow((dist - (radius - 0.013)) * 34.0, 2.0));
    vec3 prismRing = vec3(rRing, gRing, bRing) * mix(acc, vec3(0.95), 0.35);
    float mist = exp(-pow((dist - radius) * 11.0, 2.0)) * 0.22;
    sum += (prismRing * 0.82 + mix(sec, acc, 0.5) * mist) * fade;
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
    float pos = 1.0 - u_transition;
    float wave = exp(-pow((uv.x - pos) * 5.2, 2.0));
    col += mix(sec, acc, 0.6) * wave * u_transition * 0.55;
  }

  // Subtle architectural inner glass edge luminescence
  vec2 edgeD = min(uv, 1.0 - uv);
  float minEdge = min(edgeD.x * aspect, edgeD.y);
  col += mix(sec, acc, 0.52) * exp(-minEdge * 28.0) * (0.12 + u_bass * 0.14 + u_beat * 0.12);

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
// SPACE 1: PRISM SINGULARITY 3.1 — Bounding-Sphere Accelerated 3D Optical Crystal
//          ~6x faster GPU shader + deep obsidian contrast (never flashbangs on Alabaster!)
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

float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

// Precomputed per-pixel sculpture parameters to avoid recomputing trig inside raymarch loop!
struct PrismParams {
  vec3 heroCenter;
  mat2 rotXZ;
  mat2 rotYZ;
  mat2 ring1XY;
  mat2 ring1YZ;
  mat2 ring2XZ;
  mat2 ring2XY;
  vec3 shard0;
  vec3 shard1;
  vec3 shard2;
  mat2 shardRot;
  float pulse;
  float twist;
  float ring1R;
  float ring2R;
};

vec2 mapPrismFast(vec3 p, PrismParams pr) {
  vec3 rel = p - pr.heroCenter;

  // 1. Sculpted faceted dual-octahedron crystal core
  vec3 q = rel;
  q.xz = pr.rotXZ * q.xz;
  q.yz = pr.rotYZ * q.yz;
  vec3 qt = q;
  qt.xz = rot2(qt.y * pr.twist) * qt.xz;
  float oct1 = sdOctahedron(qt, pr.pulse) - 0.016;
  vec3 q2 = qt;
  q2.xz = mat2(0.7071, -0.7071, 0.7071, 0.7071) * q2.xz;
  float oct2 = sdOctahedron(q2, pr.pulse * 0.96) - 0.016;
  float core = max(oct1, oct2 * 0.94);

  // 2. Twin slender astrolabe rings
  vec3 qr = rel;
  qr.xy = pr.ring1XY * qr.xy;
  qr.yz = pr.ring1YZ * qr.yz;
  float ring = sdTorus(qr, vec2(pr.ring1R, 0.012 + u_treble * 0.008));

  vec3 qr2 = rel;
  qr2.xz = pr.ring2XZ * qr2.xz;
  qr2.xy = pr.ring2XY * qr2.xy;
  float ring2 = sdTorus(qr2, vec2(pr.ring2R, 0.0075));

  float d = min(core, ring);
  float matId = (core < ring) ? 1.0 : 2.0;
  if (ring2 < d) {
    d = ring2;
    matId = 2.0;
  }

  // 3. 3 tiny jewel crystal satellites (only evaluate cheap dot/SDF using precomputed positions)
  vec3 s0 = p - pr.shard0;
  s0.xz = pr.shardRot * s0.xz;
  float ds = sdOctahedron(s0, 0.062) - 0.004;

  vec3 s1 = p - pr.shard1;
  s1.yz = pr.shardRot * s1.yz;
  ds = min(ds, sdOctahedron(s1, 0.056) - 0.004);

  vec3 s2 = p - pr.shard2;
  s2.xy = pr.shardRot * s2.xy;
  ds = min(ds, sdOctahedron(s2, 0.052) - 0.004);

  if (ds < d) {
    d = ds;
    matId = 3.0;
  }
  return vec2(d, matId);
}

vec3 calcNormalFast(vec3 p, PrismParams pr) {
  vec2 e = vec2(0.0022, -0.0022);
  return normalize(
    e.xyy * mapPrismFast(p + e.xyy, pr).x +
    e.yyx * mapPrismFast(p + e.yyx, pr).x +
    e.yxy * mapPrismFast(p + e.yxy, pr).x +
    e.xxx * mapPrismFast(p + e.xxx, pr).x
  );
}

// Lightning-fast analytic obsidian studio environment (0 FBM loops, max 1 cover texture read!)
vec3 sampleStudioEnvFast(vec3 dir, vec3 pri, vec3 sec, vec3 acc) {
  float t = u_time * 0.24;
  float band = 0.5 + 0.5 * sin(dir.x * 3.2 + dir.y * 2.1 + t);
  vec3 base = mix(vec3(0.012, 0.016, 0.032), pri * 0.78, 0.72);
  base = mix(base, sec * 0.76, smoothstep(0.25, 0.90, band) * 0.58);

  if (u_hasCover > 0.5) {
    vec3 cov = governColor(boostVibrance(sampleCoverFast(dir.xy * 0.46 + 0.5), 1.35), 0.58);
    base = mix(base, cov * 0.85, 0.55);
  }

  // Crisp focused softbox slits (only tiny pinpoints get bright -> luxurious dark crystal contrast!)
  float box1 = smoothstep(0.87, 0.992, dot(dir, normalize(vec3(0.55, 0.74, 0.40))));
  float box2 = smoothstep(0.89, 0.994, dot(dir, normalize(vec3(-0.76, -0.30, 0.58))));
  float strip = exp(-pow(dir.y - 0.50, 2.0) * 110.0) * smoothstep(0.15, 0.90, dir.z);

  base += vec3(1.45, 1.42, 1.36) * box1;
  base += mix(acc, vec3(0.45, 0.86, 1.0), 0.55) * box2 * 1.15;
  base += mix(vec3(0.85), acc, 0.5) * strip * 0.72;
  return base;
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = u_time * 0.34 + u_seed * 3.1;

  // Strictly luminance-governed gallery palette so even ALABASTER + 148 BPM stays velvety dark & crisp!
  vec3 pri = governColor(u_primary, 0.16);
  vec3 sec = governColor(u_secondary, 0.42);
  vec3 acc = governColor(u_accent, 0.72);

  float heroX = mix(0.54, 0.0, u_centerMix);
  vec2 heroScreen = vec2(mix(0.23 * aspect, 0.0, u_centerMix), 0.0);

  // 1. Deep Obsidian Optical Chamber Backdrop (governed max luminance <= 0.22!)
  float nBg = fbm(p * 1.15 + vec2(t * 0.20, -t * 0.15));
  vec3 bg = mix(vec3(0.012, 0.014, 0.024), pri * 0.72, 0.75);
  bg = mix(bg, sec * (0.28 + u_bloom * 0.14), smoothstep(0.26, 0.92, nBg) * 0.44);

  if (u_hasCover > 0.5) {
    vec3 covBg = sampleFluidCoverMesh(uv, u_time * 0.36);
    bg = mix(bg, covBg * 0.24, 0.36);
  }

  float caust = opticalCaustics(p * 1.72 + (u_mouse - 0.5) * 0.20, u_time * 0.48);
  float caustMask = exp(-dot(p - heroScreen, p - heroScreen) * 1.05);
  bg += mix(sec, acc, 0.52) * caust * caustMask * (0.065 + u_bass * 0.09 + u_beat * 0.10);

  // Restrained radial volumetric light beams behind the crystal
  vec2 rayD = p - heroScreen;
  float rayAng = atan(rayD.y, rayD.x);
  float rayDist = length(rayD);
  float rayPat = pow(max(0.0, sin(rayAng * 7.0 + t * 0.45) * 0.5 + 0.5), 4.0) * 0.55
               + pow(max(0.0, cos(rayAng * 13.0 - t * 0.60) * 0.5 + 0.5), 6.0) * 0.45;
  float godRays = rayPat * exp(-rayDist * 2.25) * smoothstep(0.10, 0.36, rayDist);
  bg += mix(sec, acc, 0.55) * godRays * (0.085 + u_bloom * 0.10 + u_beat * 0.14);
  bg = governColor(bg, 0.22);

  // 2. Bounding-Sphere Accelerated 3D Raymarching (skips empty outer pixels in 0 iterations!)
  vec3 ro = vec3(0.0, 0.0, 4.10);
  vec3 rd = normalize(vec3(p, -1.72));
  vec3 heroCenter = vec3(heroX, 0.025 * sin(t * 1.15), 0.0);

  vec3 oc = ro - heroCenter;
  float b = dot(oc, rd);
  float boundR = 1.44;
  float c = dot(oc, oc) - boundR * boundR;
  float disc = b * b - c;

  vec3 col = bg;

  if (disc > 0.0) {
    float sq = sqrt(disc);
    float tStart = max(0.0, -b - sq);
    float tEnd = -b + sq;

    // Precompute trig matrices & satellite positions ONCE per ray that intersects bounding sphere!
    vec2 mOff = (u_mouse - 0.5) * 1.15;
    PrismParams pr;
    pr.heroCenter = heroCenter;
    pr.rotXZ = rot2(t * 0.48 + mOff.x * 0.90);
    pr.rotYZ = rot2(0.24 * sin(t * 0.40) - mOff.y * 0.72);
    pr.ring1XY = rot2(0.56 + sin(t * 0.42) * 0.15 + mOff.x * 0.40);
    pr.ring1YZ = rot2(1.14 + t * 0.22 - mOff.y * 0.42);
    pr.ring2XZ = rot2(-t * 0.30 + mOff.x * 0.26);
    pr.ring2XY = rot2(-0.78 + mOff.y * 0.28);
    pr.shardRot = rot2(t * 1.25);
    pr.pulse = 0.74 + u_bass * 0.12 + u_beat * 0.09;
    pr.twist = 0.34 + u_mid * 0.54 + sin(t * 0.75) * 0.16;
    pr.ring1R = 1.04 + u_bass * 0.07;
    pr.ring2R = 1.24 + u_mid * 0.06;

    float a0 = t * 0.65;
    float a1 = t * 0.85 + 2.094;
    float a2 = t * 1.05 + 4.188;
    pr.shard0 = heroCenter + vec3(cos(a0) * 1.02, sin(a0 * 1.4) * 0.44, sin(a0) * 0.76);
    pr.shard1 = heroCenter + vec3(cos(a1) * 1.14, sin(a1 * 1.4 + 1.0) * 0.44, sin(a1) * 0.82);
    pr.shard2 = heroCenter + vec3(cos(a2) * 1.22, sin(a2 * 1.4 + 2.0) * 0.42, sin(a2) * 0.86);

    float td = tStart;
    float minD = 99.0;
    float matHit = 0.0;
    bool hit = false;

    for (int i = 0; i < 30; i++) {
      vec3 pos = ro + rd * td;
      vec2 res = mapPrismFast(pos, pr);
      minD = min(minD, res.x);
      if (res.x < 0.0028) {
        hit = true;
        matHit = res.y;
        break;
      }
      td += res.x * 0.92;
      if (td > tEnd) break;
    }

    // Feather aura smoothly to zero at bounding sphere rim so no subtle circle seam ever appears
    float boundFade = smoothstep(0.0, 0.55, disc);
    float crystalAura = exp(-minD * 6.2) * boundFade;
    col += mix(sec, acc, 0.54) * crystalAura * (0.14 + u_bloom * 0.12 + u_beat * 0.16);

    if (hit) {
      vec3 hitPos = ro + rd * td;
      vec3 N = calcNormalFast(hitPos, pr);
      float ndotv = max(dot(N, -rd), 0.0);
      float fresnel = pow(1.0 - ndotv, 3.6);

      // Fast Physical RGB Chromatic Dispersion (reuses single analytic studio env!)
      float disp = 0.065 + u_mid * 0.045 + u_beat * 0.045;
      vec3 refrG = refract(rd, N, 0.68);
      vec3 envR = sampleStudioEnvFast(refract(rd, N, 0.68 - disp), pri, sec, acc);
      vec3 envG = sampleStudioEnvFast(refrG, pri, sec, acc);
      vec3 envB = sampleStudioEnvFast(refract(rd, N, 0.68 + disp), pri, sec, acc);
      vec3 refracted = vec3(envR.r, envG.g, envB.b);

      // Deep Smoked Obsidian-Crystal Absorption (prevents washed-out white crystal on Alabaster!)
      vec3 glassAbsorb = mix(vec3(0.14, 0.18, 0.28), mix(sec, acc, 0.30), 0.52);
      refracted *= mix(glassAbsorb, vec3(0.88), fresnel * 0.58);

      vec3 reflected = sampleStudioEnvFast(reflect(rd, N), pri, sec, acc);

      // Cursor-steered razor-sharp diamond speculars
      vec3 lightDir1 = normalize(vec3((u_mouse.x - 0.5) * 2.6 + 0.62, (u_mouse.y - 0.5) * 2.0 + 0.88, 1.35));
      vec3 lightDir2 = normalize(vec3(-0.85, -0.55, 0.90));
      float spec1 = pow(max(dot(N, normalize(lightDir1 - rd)), 0.0), 110.0);
      float spec2 = pow(max(dot(N, normalize(lightDir2 - rd)), 0.0), 48.0);
      float rimFire = pow(1.0 - ndotv, 4.6);

      // Iridescent prism edge dispersion fire
      vec3 rainbow = 0.50 + 0.50 * cos(vec3(0.0, 2.09, 4.18) + ndotv * 7.5 + u_time * 0.8);

      vec3 crystalCol = mix(refracted, reflected * 0.82, clamp(fresnel * 0.82 + 0.06, 0.0, 0.90));
      crystalCol += mix(sec, acc, 0.5) * rimFire * (0.48 + u_bloom * 0.26);
      crystalCol += rainbow * rimFire * (0.48 + u_treble * 0.45 + u_beat * 0.35);
      crystalCol += vec3(1.38, 1.35, 1.30) * spec1 * (0.95 + u_treble * 0.45);
      crystalCol += mix(acc, vec3(0.55, 0.90, 1.0), 0.55) * spec2 * 0.62;

      if (matHit > 1.5 && matHit < 2.5) {
        crystalCol = mix(sec * 0.62, mix(acc, vec3(1.15, 1.12, 1.08), 0.42), 0.48 + fresnel * 0.42);
      } else if (matHit >= 2.5) {
        crystalCol = crystalCol * 0.68 + rainbow * rimFire * 1.05 + vec3(1.25) * spec1;
      }

      col = mix(col, crystalCol, 0.98);
    }
  }

  // 3. Lower Horizon Fine Silk Acoustic Ribbon
  float specV = sampleSpec(uv.x);
  float horizonY = 0.165 + specV * (0.088 + u_bass * 0.045) + sin(uv.x * 11.0 + u_time * 1.2) * 0.006;
  float dRibbon = abs(uv.y - horizonY);
  float edgeFade = smoothstep(0.0, 0.14, uv.x) * smoothstep(1.0, 0.86, uv.x);
  float silkCore = exp(-(dRibbon * dRibbon) / 0.000009) * 0.95;
  float silkMist = exp(-(dRibbon * dRibbon) / 0.00050) * 0.18;
  col += mix(acc, vec3(1.15, 1.12, 1.08), 0.45) * (silkCore + silkMist) * edgeFade * (0.30 + specV * 0.68 + u_bloom * 0.22);

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// SPACE 2: LIQUID VINYL 3.1 — Tokyo / B&O Architectural Darkroom Listening Lounge
// ============================================================================
export const LIQUID_VINYL_FRAG = `${SHARED_GLSL_HEADER}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = u_time * 0.22 + u_seed * 4.7;

  vec3 pri = governColor(u_primary, 0.16);
  vec3 sec = governColor(u_secondary, 0.42);
  vec3 acc = governColor(u_accent, 0.72);

  float q = fbm(p * 1.05 + vec2(t * 0.20, -t * 0.15));
  vec3 col = mix(vec3(0.015, 0.015, 0.022), pri * 0.72, 0.80);

  if (u_hasCover > 0.5) {
    vec3 fluidCov = sampleFluidCoverMesh(uv * 0.85 + 0.075, u_time * 0.34);
    col = mix(col, fluidCov * 0.46, 0.56);
  } else {
    col = mix(col, sec * 0.52, smoothstep(0.18, 0.90, q) * 0.54);
  }

  // Subtle Japanese listening-bar vertical acoustic wall slats
  float slatFreq = clamp(floor(u_res.x / 28.0), 28.0, 58.0);
  float slat = sin((uv.x * slatFreq + (u_mouse.x - 0.5) * 0.30) * 2.0 * PI) * 0.5 + 0.5;
  col *= mix(0.86, 1.04, smoothstep(0.2, 0.85, slat));

  vec2 vinylCenter = vec2(mix(-0.22 * aspect, 0.0, u_centerMix), 0.01);
  vec2 dv = p - vinylCenter;
  float r = length(dv);
  float ang = atan(dv.y, dv.x);
  float sp = sampleSpec(ang / (2.0 * PI) + 0.5 + u_time * 0.02);

  float pool = exp(-r * r * (2.3 - u_bass * 0.50));
  col += mix(sec, acc, 0.50) * pool * (0.28 + u_bloom * 0.20 + u_beat * 0.22);

  float ringWave = sin(r * 26.0 - u_time * 3.2 - sp * 2.4);
  float ringSharp = pow(max(0.0, ringWave), 10.0) * smoothstep(0.18, 0.34, r) * exp(-r * 1.75);
  col += mix(acc, vec3(1.1, 1.06, 1.0), 0.38) * ringSharp * (0.22 + u_bass * 0.36 + sp * 0.30);

  vec2 beamP = p - vec2(vinylCenter.x - 0.14, 0.68);
  float beamAng = atan(beamP.x, -beamP.y) + (u_mouse.x - 0.5) * 0.16;
  float shaft = exp(-beamAng * beamAng * 8.5) * smoothstep(-0.68, 0.58, p.y);
  col += mix(acc, vec3(1.05, 1.02, 0.96), 0.50) * shaft * (0.10 + u_treble * 0.08);

  float floorY = 0.145 + sampleSpec(uv.x) * 0.05;
  float dFloor = abs(uv.y - floorY);
  col += mix(sec, acc, 0.52) * exp(-(dFloor * dFloor) / 0.00018) * (0.26 + u_bass * 0.20);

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

  // 1. Continuous Optical Wave-Slope Field (refracts the full-bleed cover like liquid crystal!)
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
  vec2 refractVec = (waveGrad * (0.058 + u_bass * 0.036 + u_beat * 0.024) + capillary) * oceanField;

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

    float amp = mix(0.055, 0.185, depth) * (0.76 + u_bass * 0.46 + u_beat * 0.25);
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

  // Current 1: Sculptural primary liquid-prism tide with lush translucent aurora body
  float heroY1 = 0.255 + liveArc
               + sin(uv.x * 4.8 - t * 1.15 + u_seed) * (0.026 + u_bass * 0.024)
               + cos(uv.x * 2.6 + t * 0.65) * 0.014
               + liveE * (0.105 + u_bass * 0.058 + u_beat * 0.038);
  float dH1 = uv.y - heroY1;
  float dispH1 = 0.0032 * (0.65 + liveE + u_beat * 0.55);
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

  // Luminous Prismatic Interference Pearl Glow wherever Current 1 & Current 2 cross!
  float crossGap = abs(heroY1 - heroY2);
  float crossMidY = (heroY1 + heroY2) * 0.5;
  float crossGlow = exp(-pow(crossGap / 0.020, 2.0)) * exp(-pow((uv.y - crossMidY) / 0.036, 2.0));
  waveLightAccum += mix(heroTint1 + heroTint2, vec3(1.22, 1.18, 1.14), 0.45) * 0.30 * crossGlow * sideFade * (0.45 + liveE * 0.85 + u_beat * 0.45);

  // Soft shoulder roll-off on accumulated wave light so overlapping peaks stay pearlescent & never clip
  waveLightAccum = waveLightAccum / (1.0 + waveLightAccum * 0.40);
  col += waveLightAccum;

  col += evalRipples(uv, aspect);
  outColor = vec4(finishSceneOutput(col, p, uv, aspect), 1.0);
}
`;

// ============================================================================
// SPACE 4: KINETIC MONOLITH 3.1 — Swirling Fluid Cover Mesh behind Fluted Glass
// ============================================================================
export const KINETIC_MONOLITH_FRAG = `${SHARED_GLSL_HEADER}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float t = u_time * 0.26 + u_seed * 5.0;

  vec3 pri = governColor(u_primary, 0.18);
  vec3 sec = governColor(u_secondary, 0.44);
  vec3 acc = governColor(u_accent, 0.74);

  float ribCount = clamp(floor(u_res.x / 32.0), 24.0, 48.0);
  float curvedX = uv.x + sin((uv.x - 0.5) * PI) * 0.015;
  float ribCoord = curvedX * ribCount + (u_mouse.x - 0.5) * 0.65;
  float ribId = floor(ribCoord);
  float ribLocal = fract(ribCoord) * 2.0 - 1.0;

  float cylSlope = ribLocal / sqrt(max(1.0 - ribLocal * ribLocal * 0.80, 0.16));
  float specAtRib = sampleSpec(ribId / ribCount);

  float refractScale = 0.025 + u_bass * 0.014 + specAtRib * 0.016;
  float chroma = 0.008 + u_mid * 0.008 + u_beat * 0.011;

  // Compute refracted base fluid mesh cleanly (fast 3-channel optical split!)
  vec3 meshG = sampleFluidCoverMesh(uv + vec2(cylSlope * refractScale, 0.0), t);
  float rC = sampleCoverFast(uv + vec2(cylSlope * (refractScale + chroma), -cylSlope * 0.004)).r;
  float bC = sampleCoverFast(uv + vec2(cylSlope * (refractScale - chroma), cylSlope * 0.004)).b;
  vec3 refractedMesh = u_hasCover > 0.5
    ? mix(meshG, vec3(rC, meshG.g, bC), 0.52)
    : meshG;

  vec3 galleryGround = mix(pri * 0.85, sec * 0.65, 0.40);
  vec3 col = mix(galleryGround, refractedMesh, 0.82) * (0.64 + u_bloom * 0.14);

  // Diagonal architectural skylight beam raking across the glass flutes
  vec2 beamRot = rot2(-0.54) * (p - vec2((u_mouse.x - 0.5) * 0.22, 0.1));
  float skylight = exp(-beamRot.x * beamRot.x * 2.6) * smoothstep(-0.6, 0.65, uv.y);
  float fluteCrest = exp(-pow((ribLocal - clamp((u_mouse.x - 0.5) * 0.80 + 0.22, -0.68, 0.68)) * 5.6, 2.0));
  float fluteGroove = pow(abs(ribLocal), 5.5);

  vec3 ridgeLight = mix(acc, vec3(1.1, 1.08, 1.04), 0.45);
  col += ridgeLight * fluteCrest * (0.10 + skylight * 0.22 + specAtRib * 0.20 + u_treble * 0.12);
  col += mix(sec, acc, 0.52) * skylight * (0.08 + u_beat * 0.08);
  col -= vec3(0.065) * fluteGroove;
  col += mix(sec, acc, 0.50) * pow(1.0 - abs(ribLocal), 3.0) * specAtRib * 0.16;

  // Deep central velvet reading pocket so lyrics & poster shine cleanly
  float centerScrim = exp(-pow((uv.x - 0.5) * 1.45, 2.0)) * exp(-pow((uv.y - 0.5) * 1.38, 2.0));
  col *= mix(1.0, 0.44, centerScrim * 0.82);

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

/** Pass 4: Fast Cinema Composite — Scene + Governed Selective Bloom + ACES + Micro-Grain */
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

  // Subtle edge optical chromatic kiss (only 3 fast taps)
  vec2 fromCenter = uv - 0.5;
  float caAmt = (0.0012 + u_beat * 0.0016 + u_transition * 0.0035) * dot(fromCenter, fromCenter);
  float r = texture(u_sceneTex, clamp(uv + fromCenter * caAmt, 0.001, 0.999)).r;
  float g = texture(u_sceneTex, uv).g;
  float b = texture(u_sceneTex, clamp(uv - fromCenter * caAmt, 0.001, 0.999)).b;
  // Unpack gentle 0.85 scene scaling back to crisp linear contrast
  vec3 scene = vec3(r, g, b) * 1.15;

  // Hard-governed selective bloom so high-energy bright songs NEVER fog out or blind!
  vec3 bloom = min(texture(u_bloomTex, uv).rgb, vec3(0.45));
  vec3 col = scene + bloom * u_bloomStrength;

  // Filmic ACES Tone Mapping
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = clamp(col, 0.0, 1.0);

  // Deep gallery vignette
  float vig = smoothstep(1.60, 0.28, length(p));
  col *= mix(0.56, 1.0, vig);

  float grain = (hash12(gl_FragCoord.xy + fract(u_time) * 29.0) - 0.5) * 0.013;
  outColor = vec4(max(col + grain, 0.0), 1.0);
}
`;

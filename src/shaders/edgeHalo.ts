export const EDGE_HALO_VERT = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * 乐棱 5.1 — Flagship Directional Prismatic Perimeter Audio Halo Shader
 * - True perceptual intensity curve (0.05..1.0): 5%-20% is genuinely whisper-subtle & glare-free
 * - Luminance-governed optical palette prevents chalky overexposure on bright/Alabaster themes
 * - Symmetrical liquid-light comets surge outward from bottom-center around all 4 rounded corners
 * - 3 Curated Optical Modes (u_style):
 *     0 = Aurora (流体极光): velvety breathing liquid-aurora mist + braided silk ribbons + corner kiss
 *     1 = Prism  (棱镜焦散): optical refractive caustic lattice + razor RGB dispersion & corner prism fire
 *     2 = Razor  (极细丝带): architectural hairline light-bezel + gliding comet glint (zero work intrusion)
 * - Premultiplied alpha keeps the central 90%+ of the display 100% transparent & click-through.
 */
export const EDGE_HALO_FRAG = `#version 300 es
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
uniform float u_intensity;
uniform float u_opacity;
uniform float u_style; // 0.0 = aurora, 1.0 = prism, 2.0 = razor
uniform float u_spectrum[64];

const float PI = 3.14159265359;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p = p * 2.02 + vec2(3.1, 5.7);
    a *= 0.5;
  }
  return v;
}

float lumaOf(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 governColor(vec3 c, float maxLuma) {
  float l = lumaOf(c);
  return l > maxLuma ? c * (maxLuma / max(l, 0.001)) : c;
}

float sampleSpectrumSmooth(float u) {
  float folded = 1.0 - abs(fract(u * 2.0) * 2.0 - 1.0);
  float idx = clamp(folded, 0.0, 1.0) * 63.0;
  int i0 = int(floor(idx));
  int i1 = min(i0 + 1, 63);
  int im = max(i0 - 1, 0);
  int i2 = min(i0 + 2, 63);
  float f = fract(idx);
  float s0 = (u_spectrum[im] + 2.0 * u_spectrum[i0] + u_spectrum[i1]) * 0.25;
  float s1 = (u_spectrum[i0] + 2.0 * u_spectrum[i1] + u_spectrum[i2]) * 0.25;
  return mix(s0, s1, f * f * (3.0 - 2.0 * f));
}

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

void main() {
  if (u_opacity <= 0.002) {
    outColor = vec4(0.0);
    return;
  }

  vec2 px = v_uv * u_res;
  vec2 halfRes = u_res * 0.5;
  vec2 centered = px - halfRes;

  float intNorm = clamp(u_intensity, 0.0, 1.0);
  // True perceptual brightness & reach curves: 5% is whisper-soft, 60% balanced, 100% vivid
  float intGain = pow(max(intNorm, 0.0001), 1.38);
  float widthGain = mix(0.26, 1.0, pow(max(intNorm, 0.0001), 0.72));

  float cornerR = min(u_res.x, u_res.y) * 0.022;
  float sdf = sdRoundedBox(centered, halfRes, cornerR);
  float edgeDist = max(-sdf, 0.0);

  bool isRazor = u_style > 1.5;
  bool isPrism = u_style > 0.5 && u_style <= 1.5;

  float maxReach = isRazor
    ? (mix(10.0, 42.0, widthGain) + u_bass * 10.0 * widthGain)
    : (mix(26.0, 168.0, widthGain) + u_bass * 38.0 * widthGain);
  if (edgeDist > maxReach) {
    outColor = vec4(0.0);
    return;
  }

  // Governed optical palette keeps desktop halo jewel-rich & never chalky even on Alabaster
  vec3 pri = governColor(u_primary, 0.34);
  vec3 sec = governColor(u_secondary, 0.64);
  vec3 acc = governColor(u_accent, 0.86);

  // Symmetrical flow arc: 0.0 at bottom-center -> 0.5 along left/right sides -> 1.0 at top-center
  vec2 normC = centered / max(halfRes, vec2(1.0));
  float flowArc = abs(atan(normC.x, -normC.y)) / PI;
  float angle = atan(normC.y, normC.x);
  float s = fract(angle / 6.28318530718 + 0.5);

  float cornerFocus = smoothstep(0.66, 0.985, min(abs(normC.x), abs(normC.y)));
  float bottomBias = smoothstep(0.35, -0.95, normC.y);

  float t = u_time;
  float surgeWave = pow(max(0.0, sin((flowArc * 2.2 - t * 1.12) * PI)), 4.0);
  float surgeBoost = surgeWave * (0.24 + u_bass * 0.68 + u_beat * 1.12);
  float cometPhase = fract(flowArc - t * 0.34);
  float cometHead = exp(-pow(min(cometPhase, 1.0 - cometPhase) * 14.0, 2.0));
  float cometTail = exp(-cometPhase * 5.5) * smoothstep(0.0, 0.03, cometPhase) * 0.45;
  float cometGlow = (cometHead + cometTail) * (0.30 + u_bass * 0.52 + u_beat * 0.92);

  float spec = sampleSpectrumSmooth(flowArc + t * 0.015);
  float specNeighbor = sampleSpectrumSmooth(s - t * 0.014 + 0.25);

  vec2 flowCoord = vec2(cos(angle) * 2.1, sin(angle) * 2.1);
  float n1 = fbm(flowCoord + vec2(t * 0.20, -t * 0.15));
  float n2 = fbm(flowCoord * 1.85 - vec2(t * 0.14, t * 0.24));

  float colorWave = smoothstep(0.14, 0.86, n1 * 0.56 + spec * 0.45 + surgeBoost * 0.28 + 0.12 * sin(angle * 2.0 + t * 0.42));
  vec3 auraColor = mix(pri * 1.48, sec * 1.28, colorWave);
  auraColor = mix(auraColor, acc, smoothstep(0.45, 1.0, n2 * 0.50 + spec * 0.56 + u_bloom * 0.26 + cornerFocus * 0.24) * 0.82);

  vec3 coolSplit = mix(sec, vec3(0.42, 0.90, 1.0), 0.50);
  vec3 warmSplit = mix(acc, vec3(1.0, 0.78, 0.54), 0.50);
  vec3 prismRainbow = 0.54 + 0.46 * cos(vec3(0.0, 2.094, 4.188) + flowArc * 8.5 - t * 1.25);

  vec3 finalColor = vec3(0.0);
  float finalAlpha = 0.0;

  if (isRazor) {
    // ==================== STYLE 2: RAZOR — Architectural Optical Hairline Bezel ====================
    float lineInset = mix(1.4, 2.6, widthGain) + spec * mix(1.6, 8.2, widthGain) + surgeBoost * 2.4 * widthGain;
    float dLine = abs(edgeDist - lineInset);
    float dispPx = (1.1 + cornerFocus * 2.0 + u_beat * 1.1) * widthGain;
    float dCool = abs(edgeDist - (lineInset - dispPx));
    float dWarm = abs(edgeDist - (lineInset + dispPx));

    float core = exp(-(dLine * dLine) / 1.25);
    float halo = exp(-(dLine * dLine) / 18.0) * 0.42;
    float edgeKiss = exp(-pow(max(edgeDist, 0.0001) / 3.6, 1.6)) * (0.30 + surgeBoost * 0.30 + cornerFocus * 0.32);

    float cCool = exp(-(dCool * dCool) / 2.4) * (0.44 + cornerFocus * 0.52);
    float cWarm = exp(-(dWarm * dWarm) / 2.4) * (0.44 + cornerFocus * 0.52);

    vec3 lineCol = mix(acc, vec3(1.0, 0.99, 0.96), clamp(spec * 0.48 + u_treble * 0.36 + cometHead * 0.42, 0.0, 0.86));
    float strength = (0.14 + intGain * 0.96) * (0.60 + spec * 0.52 + surgeBoost * 0.44 + cometGlow * 0.40);

    finalColor = auraColor * edgeKiss * 0.58
      + lineCol * (core * 1.14 + halo * 0.48) * strength
      + (coolSplit * cCool + warmSplit * cWarm) * strength * 0.72
      + mix(prismRainbow, vec3(1.0), 0.36) * cometHead * (core * 0.72 + halo * 0.38) * (0.42 + u_beat * 0.68);
    finalAlpha = clamp(edgeKiss * 0.48 + (core * 0.92 + halo * 0.42) * strength, 0.0, 0.95);
  } else {
    // ==================== STYLE 0 (AURORA) & STYLE 1 (PRISM CAUSTICS) ====================
    float baseWidth = mix(7.0, 50.0, widthGain) * (isPrism ? 0.94 : 1.0);
    float dynamicWidth = baseWidth * (0.76 + n1 * 0.42 + u_bass * 0.40 + spec * 0.50 + surgeBoost * 0.36 + bottomBias * 0.14);
    float auraFalloff = exp(-pow(max(edgeDist, 0.0001) / max(dynamicWidth, 3.0), 1.42));
    float outerKiss = exp(-pow(max(edgeDist, 0.0001) / mix(3.4, 7.0, widthGain), 1.58)) * (0.36 + u_bloom * 0.24 + cornerFocus * 0.32);
    float auraAlpha = auraFalloff * (0.12 + intGain * 0.64 + u_bass * 0.16 * widthGain + surgeBoost * 0.16 * widthGain) + outerKiss * 0.28;

    float silkInset = mix(2.0, 10.0, widthGain);
    float waveAmp = mix(3.5, 36.0, widthGain);
    float undulA = sin(angle * 8.0 + t * 2.15) * 2.0 * widthGain + sin(angle * 18.0 - t * 2.8) * 0.8 * widthGain;
    float undulB = cos(angle * 7.0 - t * 2.35 + 1.4) * 2.2 * widthGain + sin(angle * 14.0 + t * 2.2) * 0.8 * widthGain;

    float silkPos1 = silkInset
      + spec * waveAmp * (0.86 + u_bass * 0.42)
      + surgeBoost * 8.5 * widthGain
      + undulA * (0.38 + u_mid * 0.82);
    float silkPos2 = silkInset * 0.82
      + mix(specNeighbor, spec, 0.45) * (waveAmp * 0.76)
      + cometGlow * 6.0 * widthGain
      + undulB * (0.42 + u_treble * 0.82);

    float dSilk1 = abs(edgeDist - silkPos1);
    float dSilk2 = abs(edgeDist - silkPos2);
    float dispSpread = ((isPrism ? 4.2 : 2.4) + u_bass * 1.7 + cornerFocus * 3.4 + u_beat * 2.1) * widthGain;
    float dPrismCool = abs(edgeDist - (silkPos1 - dispSpread));
    float dPrismWarm = abs(edgeDist - (silkPos1 + dispSpread));

    float silkCore1 = exp(-(dSilk1 * dSilk1) / (isPrism ? 1.75 : 2.10));
    float silkGlow1 = exp(-(dSilk1 * dSilk1) / 28.0) * 0.50;
    float silkCore2 = exp(-(dSilk2 * dSilk2) / 2.5) * 0.68;
    float silkGlow2 = exp(-(dSilk2 * dSilk2) / 22.0) * 0.32;
    float prismEdgeCool = exp(-(dPrismCool * dPrismCool) / (isPrism ? 4.4 : 5.0)) * (0.46 + u_bloom * 0.24 + cornerFocus * 0.52);
    float prismEdgeWarm = exp(-(dPrismWarm * dPrismWarm) / (isPrism ? 4.4 : 5.0)) * (0.46 + u_bloom * 0.24 + cornerFocus * 0.52);

    float crossGap = abs(silkPos1 - silkPos2);
    float crossMid = (silkPos1 + silkPos2) * 0.5;
    float crossPearl = exp(-(crossGap * crossGap) / 14.0) * exp(-pow((edgeDist - crossMid) / 6.0, 2.0));

    float caustWave = abs(sin(flowArc * 28.0 + t * 2.4 + n1 * 4.0) * cos(edgeDist * 0.12 - t * 1.8 + n2 * 3.0));
    float caustNet = pow(max(1.0 - clamp(caustWave, 0.0, 1.0), 0.0001), 4.6) * auraFalloff;
    float causticSparkle = pow(max(0.0, sin(angle * 34.0 + t * 3.8) * cos(angle * 19.0 - t * 2.6)), 6.0)
      * exp(-(dSilk1 * dSilk1) / 14.0) * (0.16 + u_treble * 0.68);

    vec3 silkColor1 = mix(acc, vec3(1.0, 0.985, 0.96), clamp(spec * 0.48 + u_treble * 0.32 + cometHead * 0.36, 0.0, 0.84));
    vec3 silkColor2 = mix(sec, mix(acc, prismRainbow, 0.36), 0.58);
    float silkStrength = (0.14 + intGain * 0.92) * (0.54 + spec * 0.64 + u_bloom * 0.24 + surgeBoost * 0.32);

    finalColor = auraColor * auraAlpha * (isPrism ? 0.78 : 0.96)
      + silkColor1 * (silkCore1 * 1.00 + silkGlow1 * 0.52 + causticSparkle * 0.80) * silkStrength
      + silkColor2 * (silkCore2 * 0.82 + silkGlow2 * 0.40) * silkStrength
      + (coolSplit * prismEdgeCool + warmSplit * prismEdgeWarm) * silkStrength * (isPrism ? 1.08 : 0.70)
      + mix(silkColor1, vec3(1.0, 0.99, 0.96), 0.45) * crossPearl * (0.26 + spec * 0.40 + u_beat * 0.34)
      + mix(acc, vec3(1.0, 0.98, 0.95), 0.52) * cometGlow * (silkCore1 * 0.64 + outerKiss * 0.52);

    if (isPrism) {
      finalColor += mix(prismRainbow, acc, 0.36) * caustNet * (0.40 + u_bass * 0.52 + u_beat * 0.64) * (0.14 + intGain * 0.92);
      finalColor += prismRainbow * cornerFocus * outerKiss * (0.38 + u_beat * 0.88);
    } else {
      finalColor += mix(prismRainbow, acc, 0.56) * cornerFocus * outerKiss * (0.20 + u_beat * 0.44);
    }

    finalAlpha = clamp(
      auraAlpha * 0.80
        + (silkCore1 * 0.90 + silkGlow1 * 0.44 + silkCore2 * 0.52 + crossPearl * 0.30) * silkStrength
        + (isPrism ? caustNet * 0.34 : 0.0),
      0.0,
      0.95
    );
  }

  // Soft shoulder roll-off keeps premultiplied self-emissive glow silky & never clipped on DWM
  finalColor = finalColor / (1.0 + finalColor * 0.22);
  // Master perceptual intensity multiplier ensures 5%-20% is genuinely whisper-subtle
  float perceptualMaster = mix(0.055, 1.0, intGain);
  float master = u_opacity * perceptualMaster * smoothstep(maxReach, maxReach * 0.54, edgeDist);
  finalAlpha *= master;
  finalColor *= master;

  outColor = vec4(finalColor, finalAlpha);
}
`;

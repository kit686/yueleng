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
 * 乐棱 5.0 — Flagship Directional Prismatic Perimeter Audio Halo Shader
 * - Luminance-governed optical palette prevents chalky overexposure on bright/Alabaster themes
 * - Symmetrical liquid-light comets surge outward from bottom-center around all 4 rounded corners
 * - Braided twin harmonic acoustic silk ribbons with RGB prism dispersion & crossing pearl caustics
 * - 3 Curated Optical Modes (u_style):
 *     0 = Aurora (流体极光): velvety breathing liquid-aurora mist + braided silk ribbons + corner kiss
 *     1 = Prism  (棱镜焦散): optical refractive caustic lattice + razor RGB dispersion & corner prism fire
 *     2 = Razor  (极细丝带): architectural 3-10px hairline light-bezel + gliding comet glint (zero work intrusion)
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

  float cornerR = min(u_res.x, u_res.y) * 0.022;
  float sdf = sdRoundedBox(centered, halfRes, cornerR);
  float edgeDist = max(-sdf, 0.0);

  bool isRazor = u_style > 1.5;
  bool isPrism = u_style > 0.5 && u_style <= 1.5;

  float maxReach = isRazor
    ? (mix(22.0, 44.0, u_intensity) + u_bass * 12.0)
    : (mix(84.0, 178.0, u_intensity) + u_bass * 44.0);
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

  // Corner prism concentration factor (peaks cleanly in all 4 rounded screen corners!)
  float cornerFocus = smoothstep(0.66, 0.985, min(abs(normC.x), abs(normC.y)));
  float bottomBias = smoothstep(0.35, -0.95, normC.y);

  float t = u_time;
  // Directional traveling bass surge + sleek twin light comets orbiting symmetrically bottom -> corners -> top
  float surgeWave = pow(max(0.0, sin((flowArc * 2.2 - t * 1.12) * PI)), 4.0);
  float surgeBoost = surgeWave * (0.28 + u_bass * 0.72 + u_beat * 1.05);
  float cometPhase = fract(flowArc - t * 0.34);
  float cometHead = exp(-pow(min(cometPhase, 1.0 - cometPhase) * 14.0, 2.0));
  float cometTail = exp(-cometPhase * 5.5) * smoothstep(0.0, 0.03, cometPhase) * 0.45;
  float cometGlow = (cometHead + cometTail) * (0.35 + u_bass * 0.55 + u_beat * 0.85);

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
    float lineInset = 2.4 + spec * mix(3.2, 8.8, u_intensity) + surgeBoost * 2.8;
    float dLine = abs(edgeDist - lineInset);
    float dispPx = 1.5 + cornerFocus * 2.2 + u_beat * 1.0;
    float dCool = abs(edgeDist - (lineInset - dispPx));
    float dWarm = abs(edgeDist - (lineInset + dispPx));

    float core = exp(-(dLine * dLine) / 1.25);
    float halo = exp(-(dLine * dLine) / 20.0) * 0.45;
    float edgeKiss = exp(-pow(edgeDist / 3.8, 1.6)) * (0.34 + surgeBoost * 0.32 + cornerFocus * 0.34);

    float cCool = exp(-(dCool * dCool) / 2.5) * (0.48 + cornerFocus * 0.55);
    float cWarm = exp(-(dWarm * dWarm) / 2.5) * (0.48 + cornerFocus * 0.55);

    vec3 lineCol = mix(acc, vec3(1.0, 0.99, 0.96), clamp(spec * 0.50 + u_treble * 0.38 + cometHead * 0.45, 0.0, 0.88));
    float strength = (0.56 + u_intensity * 0.54) * (0.62 + spec * 0.54 + surgeBoost * 0.44 + cometGlow * 0.42);

    finalColor = auraColor * edgeKiss * 0.62
      + lineCol * (core * 1.18 + halo * 0.52) * strength
      + (coolSplit * cCool + warmSplit * cWarm) * strength * 0.76
      + mix(prismRainbow, vec3(1.0), 0.38) * cometHead * (core * 0.75 + halo * 0.40) * (0.45 + u_beat * 0.65);
    finalAlpha = clamp(edgeKiss * 0.54 + (core * 0.94 + halo * 0.44) * strength, 0.0, 0.95);
  } else {
    // ==================== STYLE 0 (AURORA) & STYLE 1 (PRISM CAUSTICS) ====================
    float baseWidth = mix(20.0, 54.0, u_intensity) * (isPrism ? 0.94 : 1.0);
    float dynamicWidth = baseWidth * (0.78 + n1 * 0.44 + u_bass * 0.42 + spec * 0.52 + surgeBoost * 0.36 + bottomBias * 0.14);
    float auraFalloff = exp(-pow(edgeDist / max(dynamicWidth, 4.0), 1.38));
    float outerKiss = exp(-pow(edgeDist / 7.2, 1.55)) * (0.42 + u_bloom * 0.26 + cornerFocus * 0.34);
    float auraAlpha = auraFalloff * (0.42 + u_intensity * 0.36 + u_bass * 0.18 + surgeBoost * 0.18) + outerKiss * 0.30;

    // Braided Twin Harmonic Acoustic Silk Curves hugging the perimeter!
    float silkInset = mix(4.6, 10.5, u_intensity);
    float waveAmp = mix(11.0, 38.0, u_intensity);
    float undulA = sin(angle * 8.0 + t * 2.15) * 2.2 + sin(angle * 18.0 - t * 2.8) * 0.9;
    float undulB = cos(angle * 7.0 - t * 2.35 + 1.4) * 2.4 + sin(angle * 14.0 + t * 2.2) * 0.9;

    float silkPos1 = silkInset
      + spec * waveAmp * (0.86 + u_bass * 0.44)
      + surgeBoost * 9.5
      + undulA * (0.40 + u_mid * 0.85);
    float silkPos2 = silkInset * 0.82
      + mix(specNeighbor, spec, 0.45) * (waveAmp * 0.78)
      + cometGlow * 6.5
      + undulB * (0.45 + u_treble * 0.85);

    float dSilk1 = abs(edgeDist - silkPos1);
    float dSilk2 = abs(edgeDist - silkPos2);
    float dispSpread = (isPrism ? 4.4 : 2.5) + u_bass * 1.8 + cornerFocus * 3.6 + u_beat * 2.0;
    float dPrismCool = abs(edgeDist - (silkPos1 - dispSpread));
    float dPrismWarm = abs(edgeDist - (silkPos1 + dispSpread));

    float silkCore1 = exp(-(dSilk1 * dSilk1) / (isPrism ? 1.75 : 2.15));
    float silkGlow1 = exp(-(dSilk1 * dSilk1) / 30.0) * 0.54;
    float silkCore2 = exp(-(dSilk2 * dSilk2) / 2.6) * 0.72;
    float silkGlow2 = exp(-(dSilk2 * dSilk2) / 24.0) * 0.34;
    float prismEdgeCool = exp(-(dPrismCool * dPrismCool) / (isPrism ? 4.6 : 5.2)) * (0.50 + u_bloom * 0.25 + cornerFocus * 0.55);
    float prismEdgeWarm = exp(-(dPrismWarm * dPrismWarm) / (isPrism ? 4.6 : 5.2)) * (0.50 + u_bloom * 0.25 + cornerFocus * 0.55);

    // Luminous Prismatic Pearl Bloom wherever the two braided silk curves cross!
    float crossGap = abs(silkPos1 - silkPos2);
    float crossMid = (silkPos1 + silkPos2) * 0.5;
    float crossPearl = exp(-(crossGap * crossGap) / 14.0) * exp(-pow((edgeDist - crossMid) / 6.0, 2.0));

    // Optical caustics web along the perimeter (extra jewel-like in Prism mode!)
    float caustWave = abs(sin(flowArc * 28.0 + t * 2.4 + n1 * 4.0) * cos(edgeDist * 0.12 - t * 1.8 + n2 * 3.0));
    float caustNet = pow(1.0 - clamp(caustWave, 0.0, 1.0), 4.6) * auraFalloff;
    float causticSparkle = pow(max(0.0, sin(angle * 34.0 + t * 3.8) * cos(angle * 19.0 - t * 2.6)), 6.0)
      * exp(-(dSilk1 * dSilk1) / 14.0) * (0.18 + u_treble * 0.70);

    vec3 silkColor1 = mix(acc, vec3(1.0, 0.985, 0.96), clamp(spec * 0.52 + u_treble * 0.34 + cometHead * 0.38, 0.0, 0.85));
    vec3 silkColor2 = mix(sec, mix(acc, prismRainbow, 0.36), 0.58);
    float silkStrength = (0.46 + u_intensity * 0.60) * (0.56 + spec * 0.66 + u_bloom * 0.26 + surgeBoost * 0.32);

    finalColor = auraColor * auraAlpha * (isPrism ? 0.80 : 1.0)
      + silkColor1 * (silkCore1 * 1.04 + silkGlow1 * 0.56 + causticSparkle * 0.85) * silkStrength
      + silkColor2 * (silkCore2 * 0.86 + silkGlow2 * 0.44) * silkStrength
      + (coolSplit * prismEdgeCool + warmSplit * prismEdgeWarm) * silkStrength * (isPrism ? 1.12 : 0.74)
      + mix(silkColor1, vec3(1.0, 0.99, 0.96), 0.45) * crossPearl * (0.28 + spec * 0.42 + u_beat * 0.35)
      + mix(acc, vec3(1.0, 0.98, 0.95), 0.55) * cometGlow * (silkCore1 * 0.68 + outerKiss * 0.55);

    if (isPrism) {
      finalColor += mix(prismRainbow, acc, 0.36) * caustNet * (0.44 + u_bass * 0.54 + u_beat * 0.62) * (0.5 + u_intensity * 0.58);
      // Corner prismatic diamond fire burst on beats
      finalColor += prismRainbow * cornerFocus * outerKiss * (0.44 + u_beat * 0.90);
    } else {
      // Subtle elegant corner prism kiss even in Aurora mode
      finalColor += mix(prismRainbow, acc, 0.56) * cornerFocus * outerKiss * (0.22 + u_beat * 0.44);
    }

    finalAlpha = clamp(
      auraAlpha * 0.82
        + (silkCore1 * 0.92 + silkGlow1 * 0.46 + silkCore2 * 0.54 + crossPearl * 0.32) * silkStrength
        + (isPrism ? caustNet * 0.36 : 0.0),
      0.0,
      0.96
    );
  }

  // Soft shoulder roll-off keeps premultiplied self-emissive glow silky & never clipped on DWM
  finalColor = finalColor / (1.0 + finalColor * 0.22);
  float master = u_opacity * smoothstep(maxReach, maxReach * 0.56, edgeDist);
  finalAlpha *= master;
  finalColor *= master;

  outColor = vec4(finalColor, finalAlpha);
}
`;

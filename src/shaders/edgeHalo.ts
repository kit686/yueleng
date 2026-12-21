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
 * 乐棱 3.0 — Directional Prismatic Perimeter Audio Halo Shader
 * - Traveling bass energy surges outward from bottom-center symmetrically around the 4 rounded corners
 * - Corner prism focal flares split light into subtle optical RGB dispersion on beats
 * - 3 Curated Optical Modes (u_style):
 *     0 = Aurora (流体极光): lush breathing fluid ambient aura + prismatic silk ribbon
 *     1 = Prism  (棱镜焦散): optical refractive caustics + vivid RGB chromatic dispersion & corner prism fire
 *     2 = Razor  (极细丝带): ultra-sleek 3-11px architectural hairline laser ambient edge (zero work intrusion)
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
    : (mix(82.0, 174.0, u_intensity) + u_bass * 42.0);
  if (edgeDist > maxReach) {
    outColor = vec4(0.0);
    return;
  }

  // Symmetrical flow arc: 0.0 at bottom-center -> 0.5 along left/right sides -> 1.0 at top-center
  vec2 normC = centered / max(halfRes, vec2(1.0));
  float flowArc = abs(atan(normC.x, -normC.y)) / PI;
  float angle = atan(normC.y, normC.x);
  float s = fract(angle / 6.28318530718 + 0.5);

  // Corner prism concentration factor (peaks cleanly in all 4 rounded screen corners!)
  float cornerFocus = smoothstep(0.68, 0.985, min(abs(normC.x), abs(normC.y)));
  float bottomBias = smoothstep(0.35, -0.95, normC.y);

  float t = u_time;
  // Directional traveling bass wave surging outward from bottom-center around the corners!
  float surgeWave = pow(max(0.0, sin((flowArc * 2.2 - t * 1.15) * PI)), 4.0);
  float surgeBoost = surgeWave * (0.28 + u_bass * 0.72 + u_beat * 1.05);

  float spec = sampleSpectrumSmooth(flowArc + t * 0.016);
  float specNeighbor = sampleSpectrumSmooth(s - t * 0.014 + 0.25);

  vec2 flowCoord = vec2(cos(angle) * 2.1, sin(angle) * 2.1);
  float n1 = fbm(flowCoord + vec2(t * 0.22, -t * 0.16));
  float n2 = fbm(flowCoord * 1.9 - vec2(t * 0.15, t * 0.26));

  float colorWave = smoothstep(0.14, 0.86, n1 * 0.58 + spec * 0.45 + surgeBoost * 0.28 + 0.12 * sin(angle * 2.0 + t * 0.45));
  vec3 auraColor = mix(u_primary * 1.55, u_secondary * 1.32, colorWave);
  auraColor = mix(auraColor, u_accent, smoothstep(0.46, 1.0, n2 * 0.52 + spec * 0.56 + u_bloom * 0.26 + cornerFocus * 0.22) * 0.82);

  vec3 coolSplit = mix(u_secondary, vec3(0.40, 0.88, 1.0), 0.52);
  vec3 warmSplit = mix(u_accent, vec3(1.0, 0.78, 0.52), 0.52);
  vec3 prismRainbow = 0.55 + 0.45 * cos(vec3(0.0, 2.09, 4.18) + flowArc * 9.0 - t * 1.4);

  vec3 finalColor = vec3(0.0);
  float finalAlpha = 0.0;

  if (isRazor) {
    // ==================== STYLE 2: RAZOR — Ultra-Sleek Architectural Hairline Ribbon ====================
    float lineInset = 2.6 + spec * mix(3.5, 9.5, u_intensity) + surgeBoost * 3.0;
    float dLine = abs(edgeDist - lineInset);
    float dCool = abs(edgeDist - (lineInset - 1.6 - cornerFocus * 2.4));
    float dWarm = abs(edgeDist - (lineInset + 1.6 + cornerFocus * 2.4));

    float core = exp(-(dLine * dLine) / 1.35);
    float halo = exp(-(dLine * dLine) / 22.0) * 0.48;
    float edgeKiss = exp(-pow(edgeDist / 4.2, 1.6)) * (0.36 + surgeBoost * 0.35 + cornerFocus * 0.32);

    float cCool = exp(-(dCool * dCool) / 2.8) * (0.48 + cornerFocus * 0.55);
    float cWarm = exp(-(dWarm * dWarm) / 2.8) * (0.48 + cornerFocus * 0.55);

    vec3 lineCol = mix(u_accent, vec3(1.0, 0.99, 0.96), clamp(spec * 0.55 + u_treble * 0.40 + cornerFocus * 0.25, 0.0, 0.88));
    float strength = (0.58 + u_intensity * 0.55) * (0.65 + spec * 0.55 + surgeBoost * 0.48);

    finalColor = auraColor * edgeKiss * 0.65
      + lineCol * (core * 1.25 + halo * 0.55) * strength
      + (coolSplit * cCool + warmSplit * cWarm) * strength * 0.78;
    finalAlpha = clamp(edgeKiss * 0.58 + (core * 0.96 + halo * 0.46) * strength, 0.0, 0.96);
  } else {
    // ==================== STYLE 0 (AURORA) & STYLE 1 (PRISM CAUSTICS) ====================
    float baseWidth = mix(20.0, 54.0, u_intensity) * (isPrism ? 0.92 : 1.0);
    float dynamicWidth = baseWidth * (0.78 + n1 * 0.46 + u_bass * 0.42 + spec * 0.52 + surgeBoost * 0.38 + bottomBias * 0.14);
    float auraFalloff = exp(-pow(edgeDist / max(dynamicWidth, 4.0), 1.38));
    float outerKiss = exp(-pow(edgeDist / 7.5, 1.55)) * (0.44 + u_bloom * 0.28 + cornerFocus * 0.32);
    float auraAlpha = auraFalloff * (0.44 + u_intensity * 0.36 + u_bass * 0.18 + surgeBoost * 0.18) + outerKiss * 0.32;

    // Silk Acoustic Curve undulating smoothly along the border
    float silkInset = mix(4.5, 10.5, u_intensity);
    float waveAmp = mix(11.0, 40.0, u_intensity);
    float silkUndulation = sin(angle * 10.0 + t * 2.4) * 1.8 + sin(angle * 22.0 - t * 3.1) * 0.85;
    float silkCurvePos = silkInset
      + spec * waveAmp * (0.86 + u_bass * 0.46)
      + specNeighbor * (waveAmp * 0.16)
      + surgeBoost * 10.0
      + silkUndulation * (0.35 + u_mid * 0.88);

    float dSilk = abs(edgeDist - silkCurvePos);
    float dispSpread = (isPrism ? 4.4 : 2.6) + u_bass * 1.8 + cornerFocus * 3.8 + u_beat * 2.2;
    float dPrismCool = abs(edgeDist - (silkCurvePos - dispSpread));
    float dPrismWarm = abs(edgeDist - (silkCurvePos + dispSpread));

    float silkCore = exp(-(dSilk * dSilk) / (isPrism ? 1.8 : 2.2));
    float silkGlow = exp(-(dSilk * dSilk) / 30.0) * 0.56;
    float prismEdgeCool = exp(-(dPrismCool * dPrismCool) / (isPrism ? 4.8 : 5.4)) * (0.50 + u_bloom * 0.25 + cornerFocus * 0.55);
    float prismEdgeWarm = exp(-(dPrismWarm * dPrismWarm) / (isPrism ? 4.8 : 5.4)) * (0.50 + u_bloom * 0.25 + cornerFocus * 0.55);

    // Optical caustics web along the perimeter (extra vivid in Prism mode!)
    float caustWave = abs(sin(flowArc * 28.0 + t * 2.6 + n1 * 4.0) * cos(edgeDist * 0.12 - t * 1.9 + n2 * 3.0));
    float caustNet = pow(1.0 - clamp(caustWave, 0.0, 1.0), 4.5) * auraFalloff;
    float causticSparkle = pow(max(0.0, sin(angle * 36.0 + t * 4.2) * cos(angle * 19.0 - t * 2.8)), 6.0)
      * exp(-(dSilk * dSilk) / 14.0) * (0.20 + u_treble * 0.72);

    float ghostPos = silkInset * 0.68 + specNeighbor * (waveAmp * 0.66) + sin(angle * 8.0 - t * 1.9) * 2.5;
    float dGhost = abs(edgeDist - ghostPos);
    float ghostThread = exp(-(dGhost * dGhost) / 3.8) * 0.42;

    vec3 silkColor = mix(u_accent, vec3(1.0, 0.985, 0.96), clamp(spec * 0.58 + u_treble * 0.36, 0.0, 0.86));
    vec3 ghostColor = mix(u_secondary, u_accent, 0.55);
    float silkStrength = (0.46 + u_intensity * 0.62) * (0.58 + spec * 0.68 + u_bloom * 0.26 + surgeBoost * 0.34);

    finalColor = auraColor * auraAlpha * (isPrism ? 0.82 : 1.0)
      + silkColor * (silkCore * 1.08 + silkGlow * 0.60 + causticSparkle * 0.90) * silkStrength
      + (coolSplit * prismEdgeCool + warmSplit * prismEdgeWarm) * silkStrength * (isPrism ? 1.15 : 0.76)
      + ghostColor * ghostThread * silkStrength;

    if (isPrism) {
      finalColor += mix(prismRainbow, u_accent, 0.35) * caustNet * (0.45 + u_bass * 0.55 + u_beat * 0.65) * (0.5 + u_intensity * 0.6);
      // Corner prismatic diamond fire burst on beats
      finalColor += prismRainbow * cornerFocus * outerKiss * (0.45 + u_beat * 0.95);
    } else {
      // Subtle elegant corner prism kiss even in Aurora mode
      finalColor += mix(prismRainbow, u_accent, 0.55) * cornerFocus * outerKiss * (0.22 + u_beat * 0.45);
    }

    finalAlpha = clamp(
      auraAlpha * 0.84
        + (silkCore * 0.94 + silkGlow * 0.48 + ghostThread * 0.34) * silkStrength
        + (isPrism ? caustNet * 0.38 : 0.0),
      0.0,
      0.97
    );
  }

  float master = u_opacity * smoothstep(maxReach, maxReach * 0.58, edgeDist);
  finalAlpha *= master;
  finalColor *= master;

  outColor = vec4(finalColor, finalAlpha);
}
`;

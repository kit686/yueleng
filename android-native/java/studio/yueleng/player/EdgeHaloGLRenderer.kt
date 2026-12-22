package studio.yueleng.player

import android.app.KeyguardManager
import android.content.Context
import android.opengl.GLES30
import android.os.PowerManager
import android.os.SystemClock
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * Native OpenGL ES 3.0 renderer for 乐棱 Android System-Wide Edge Halo Overlay.
 * Runs the GLSL ES 300 directional prismatic perimeter halo shader synced with desktop
 * (`src/shaders/edgeHalo.ts`), using real Rust PCM-tap beat kicks (`beatKick`) and a true
 * perceptual intensity curve (`0.05..1.0`) plus physical display rounded-corner radius.
 */
class EdgeHaloGLRenderer(private val context: Context) {
    private val keyguardManager = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager

    @Volatile var physicalCornerRadiusPx: Float = 0f

    private var program = 0
    private var quadBuffer: FloatBuffer? = null
    private var width = 1080
    private var height = 2400

    private var aPosLoc = -1
    private var uResLoc = -1
    private var uTimeLoc = -1
    private var uPrimaryLoc = -1
    private var uSecondaryLoc = -1
    private var uAccentLoc = -1
    private var uBassLoc = -1
    private var uMidLoc = -1
    private var uTrebleLoc = -1
    private var uBloomLoc = -1
    private var uBeatLoc = -1
    private var uIntensityLoc = -1
    private var uOpacityLoc = -1
    private var uStyleLoc = -1
    private var uCornerRadiusLoc = -1
    private var uSpectrumLoc = -1

    private val rawSpec = FloatArray(64)
    private val renderSpec = FloatArray(64)
    private val pri = FloatArray(3)
    private val sec = FloatArray(3)
    private val acc = FloatArray(3)

    private var startTimeMs = 0L
    private var lastFrameMs = 0L
    private var currentOpacity = 0f
    private var subAvg = 0.14f
    private var subPrev = 0f
    private var subCeil = 0.35f
    private var beatImpulse = 0f

    fun onSurfaceCreated() {
        GLES30.glClearColor(0f, 0f, 0f, 0f)
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_BLEND)

        val vs = compileShader(GLES30.GL_VERTEX_SHADER, VERT_SRC)
        val fs = compileShader(GLES30.GL_FRAGMENT_SHADER, FRAG_SRC)
        if (vs == 0 || fs == 0) return

        program = GLES30.glCreateProgram()
        GLES30.glAttachShader(program, vs)
        GLES30.glAttachShader(program, fs)
        GLES30.glLinkProgram(program)
        GLES30.glDeleteShader(vs)
        GLES30.glDeleteShader(fs)

        val linkStatus = IntArray(1)
        GLES30.glGetProgramiv(program, GLES30.GL_LINK_STATUS, linkStatus, 0)
        if (linkStatus[0] == 0) {
            GLES30.glDeleteProgram(program)
            program = 0
            return
        }

        val verts = floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, -1f, 1f, 1f, -1f, 1f, 1f)
        quadBuffer = ByteBuffer.allocateDirect(verts.size * 4)
            .order(ByteOrder.nativeOrder())
            .asFloatBuffer()
            .apply {
                put(verts)
                position(0)
            }

        aPosLoc = GLES30.glGetAttribLocation(program, "a_pos")
        uResLoc = GLES30.glGetUniformLocation(program, "u_res")
        uTimeLoc = GLES30.glGetUniformLocation(program, "u_time")
        uPrimaryLoc = GLES30.glGetUniformLocation(program, "u_primary")
        uSecondaryLoc = GLES30.glGetUniformLocation(program, "u_secondary")
        uAccentLoc = GLES30.glGetUniformLocation(program, "u_accent")
        uBassLoc = GLES30.glGetUniformLocation(program, "u_bass")
        uMidLoc = GLES30.glGetUniformLocation(program, "u_mid")
        uTrebleLoc = GLES30.glGetUniformLocation(program, "u_treble")
        uBloomLoc = GLES30.glGetUniformLocation(program, "u_bloom")
        uBeatLoc = GLES30.glGetUniformLocation(program, "u_beat")
        uIntensityLoc = GLES30.glGetUniformLocation(program, "u_intensity")
        uOpacityLoc = GLES30.glGetUniformLocation(program, "u_opacity")
        uStyleLoc = GLES30.glGetUniformLocation(program, "u_style")
        uCornerRadiusLoc = GLES30.glGetUniformLocation(program, "u_cornerRadius")
        uSpectrumLoc = GLES30.glGetUniformLocation(program, "u_spectrum")

        startTimeMs = SystemClock.uptimeMillis()
        lastFrameMs = startTimeMs
    }

    fun onSurfaceChanged(w: Int, h: Int) {
        width = max(1, w)
        height = max(1, h)
        GLES30.glViewport(0, 0, width, height)
    }

    fun release() {
        if (program != 0) {
            GLES30.glDeleteProgram(program)
            program = 0
        }
        quadBuffer = null
    }

    /** Returns true if an active visible frame was rendered, false when fully faded out. */
    fun onDrawFrame(): Boolean {
        GLES30.glClearColor(0f, 0f, 0f, 0f)
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)
        if (program == 0 || quadBuffer == null) return false

        val now = SystemClock.uptimeMillis()
        val dt = ((now - lastFrameMs) * 0.001f).coerceIn(0.004f, 0.05f)
        lastFrameMs = now
        val t = (now - startTimeMs) * 0.001f

        val isLocked = keyguardManager?.isKeyguardLocked == true
        val isInteractive = powerManager?.isInteractive != false
        val wantVisible = EdgeHaloTelemetryState.targetVisible && !isLocked && isInteractive
        val targetOp = if (wantVisible) 1.0f else 0.0f
        currentOpacity += (targetOp - currentOpacity) * min(1f, dt * 6.5f)
        if (currentOpacity < 0.003f) return false

        EdgeHaloTelemetryState.copyInto(rawSpec, pri, sec, acc)
        val playing = EdgeHaloTelemetryState.isPlaying

        for (i in 0 until 64) {
            val raw = rawSpec[i]
            val idleBreath = if (playing) 0f else (0.045f + 0.03f * sin(t * 1.4 + i * 0.28).toFloat())
            renderSpec[i] = max(raw, idleBreath)
        }

        // Low-latency beat lock: prioritize exact Rust PCM-tap beatKick + snappy sub-bass flux
        var subSum = 0f
        var subMax = 0f
        for (i in 0 until 7) {
            val v = renderSpec[i]
            subSum += v
            if (v > subMax) subMax = v
        }
        val subRaw = (subSum / 7f) * 0.55f + subMax * 0.45f
        subCeil = max(0.22f, max(subRaw, subCeil - dt * 0.09f))
        val subNorm = min(1f, subRaw / max(subCeil * 0.90f, 0.18f))
        subAvg += (subNorm - subAvg) * min(1f, dt * 2.6f)
        val subDelta = max(0f, subNorm - subAvg - 0.015f)
        val subFlux = max(0f, subNorm - subPrev)
        subPrev = subNorm

        if (playing) {
            val rustKick = EdgeHaloTelemetryState.beatKick.coerceIn(0f, 1f)
            val rustSnare = EdgeHaloTelemetryState.snareSnap.coerceIn(0f, 1f)
            val localTrigger = (subDelta * 3.0f + subFlux * 3.8f) * 0.85f
            val combinedKick = max(rustKick * 1.08f + rustSnare * 0.22f, localTrigger)
            if (combinedKick > 0.09f) {
                beatImpulse = min(1f, max(beatImpulse, combinedKick))
            }
        }
        // Crisp 240ms decay so fast EDM / hip-hop kicks pop cleanly instead of smearing
        beatImpulse = max(0f, beatImpulse - dt * 4.2f)

        val dynBass = if (playing) {
            min(1f, max(EdgeHaloTelemetryState.bass * 1.18f, subNorm * 0.88f))
        } else {
            EdgeHaloTelemetryState.bass
        }

        val fallbackCorner = min(width, height) * 0.068f
        val cornerR = if (physicalCornerRadiusPx > 4f) physicalCornerRadiusPx else fallbackCorner

        GLES30.glUseProgram(program)
        GLES30.glEnableVertexAttribArray(aPosLoc)
        GLES30.glVertexAttribPointer(aPosLoc, 2, GLES30.GL_FLOAT, false, 0, quadBuffer)

        GLES30.glUniform2f(uResLoc, width.toFloat(), height.toFloat())
        GLES30.glUniform1f(uTimeLoc, t)
        GLES30.glUniform3fv(uPrimaryLoc, 1, pri, 0)
        GLES30.glUniform3fv(uSecondaryLoc, 1, sec, 0)
        GLES30.glUniform3fv(uAccentLoc, 1, acc, 0)
        GLES30.glUniform1f(uBassLoc, dynBass)
        GLES30.glUniform1f(uMidLoc, EdgeHaloTelemetryState.mid)
        GLES30.glUniform1f(uTrebleLoc, EdgeHaloTelemetryState.treble)
        GLES30.glUniform1f(uBloomLoc, EdgeHaloTelemetryState.bloom)
        GLES30.glUniform1f(uBeatLoc, beatImpulse)
        GLES30.glUniform1f(uIntensityLoc, EdgeHaloTelemetryState.intensity.coerceIn(0.05f, 1.0f))
        GLES30.glUniform1f(uOpacityLoc, currentOpacity)
        GLES30.glUniform1f(uStyleLoc, EdgeHaloTelemetryState.style)
        GLES30.glUniform1f(uCornerRadiusLoc, cornerR)
        GLES30.glUniform1fv(uSpectrumLoc, 64, renderSpec, 0)

        GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, 6)
        GLES30.glDisableVertexAttribArray(aPosLoc)
        return true
    }

    private fun compileShader(type: Int, src: String): Int {
        val sh = GLES30.glCreateShader(type)
        GLES30.glShaderSource(sh, src)
        GLES30.glCompileShader(sh)
        val status = IntArray(1)
        GLES30.glGetShaderiv(sh, GLES30.GL_COMPILE_STATUS, status, 0)
        if (status[0] == 0) {
            GLES30.glDeleteShader(sh)
            return 0
        }
        return sh
    }

    companion object {
        private const val VERT_SRC = """#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
"""

        private const val FRAG_SRC = """#version 300 es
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
uniform float u_style;
uniform float u_cornerRadius;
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

  // Adapt halo stroke scale smoothly to mobile high-DPI displays
  float scaleFactor = clamp(min(u_res.x, u_res.y) / 1080.0, 0.72, 1.45);
  float cornerR = u_cornerRadius > 4.0 ? u_cornerRadius : min(u_res.x, u_res.y) * 0.068;
  float sdf = sdRoundedBox(centered, halfRes, cornerR);
  float edgeDist = max(-sdf, 0.0) / scaleFactor;

  bool isRazor = u_style > 1.5;
  bool isPrism = u_style > 0.5 && u_style <= 1.5;

  float maxReach = isRazor
    ? (mix(10.0, 42.0, widthGain) + u_bass * 10.0 * widthGain)
    : (mix(26.0, 168.0, widthGain) + u_bass * 38.0 * widthGain);
  if (edgeDist > maxReach) {
    outColor = vec4(0.0);
    return;
  }

  vec3 pri = governColor(u_primary, 0.34);
  vec3 sec = governColor(u_secondary, 0.64);
  vec3 acc = governColor(u_accent, 0.86);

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

  finalColor = finalColor / (1.0 + finalColor * 0.22);
  // Master perceptual intensity multiplier ensures 5%-20% is genuinely whisper-subtle
  float perceptualMaster = mix(0.055, 1.0, intGain);
  float master = u_opacity * perceptualMaster * smoothstep(maxReach, maxReach * 0.54, edgeDist);
  finalAlpha *= master;
  finalColor *= master;

  outColor = vec4(finalColor, finalAlpha);
}
"""
    }
}

package studio.yueleng.player

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.PixelFormat
import android.graphics.SurfaceTexture
import android.hardware.input.InputManager
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.RoundedCorner
import android.view.TextureView
import android.view.View
import android.view.WindowManager
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 100% Touch-Through Full-Screen Android System Overlay Service (`TYPE_APPLICATION_OVERLAY`).
 *
 * Uses a translucent `TextureView` + dedicated EGL14 OpenGL ES 3.0 render thread instead of
 * `GLSurfaceView(setZOrderOnTop=true)`, and explicitly caps `WindowManager.LayoutParams.alpha`
 * strictly below Android 12+ `InputManager.maximumObscuringOpacityForTouch` (0.8f) so Android's
 * untrusted-touch security filter NEVER blocks taps, swipes, or gestures anywhere on the phone.
 */
class EdgeHaloOverlayService : Service() {
    companion object {
        const val ACTION_SHOW = "studio.yueleng.player.HALO_SHOW"
        const val ACTION_HIDE = "studio.yueleng.player.HALO_HIDE"
        private const val EGL_OPENGL_ES3_BIT_KHR = 0x0040
    }

    private var windowManager: WindowManager? = null
    private var textureView: TextureView? = null
    private var renderer: EdgeHaloGLRenderer? = null
    private var renderThread: HaloRenderThread? = null
    private var attached = false
    @Volatile private var screenInteractive = true

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    screenInteractive = false
                    renderThread?.setPaused(true)
                }
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    screenInteractive = true
                    if (attached && EdgeHaloTelemetryState.targetVisible) {
                        renderThread?.setPaused(false)
                    }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_HIDE -> {
                detachOverlay()
                stopSelf()
            }
            else -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                attachOverlay()
            }
        }
        return START_NOT_STICKY
    }

    private fun computeSafePassThroughAlpha(): Float {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val im = getSystemService(Context.INPUT_SERVICE) as? InputManager
            val maxOp = try {
                im?.maximumObscuringOpacityForTouch ?: 0.8f
            } catch (_: Throwable) {
                0.8f
            }
            // Stay safely below Android 12+ untrusted-touch threshold (default 0.8f)
            return minOf(0.75f, (maxOp - 0.05f).coerceAtLeast(0.45f))
        }
        return 0.78f
    }

    private fun attachOverlay() {
        if (attached) {
            textureView?.visibility = View.VISIBLE
            renderThread?.setPaused(false)
            return
        }

        val wm = windowManager ?: return
        val r = EdgeHaloGLRenderer(this)
        val view = TextureView(this).apply {
            isOpaque = false
            isClickable = false
            isFocusable = false
            isFocusableInTouchMode = false
            isEnabled = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            setOnApplyWindowInsetsListener { _, insets ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val tl = insets.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius ?: 0
                    val bl = insets.getRoundedCorner(RoundedCorner.POSITION_BOTTOM_LEFT)?.radius ?: 0
                    val radius = maxOf(tl, bl)
                    if (radius > 0) {
                        r.physicalCornerRadiusPx = radius.toFloat()
                    }
                }
                insets
            }
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(
                    surface: SurfaceTexture,
                    width: Int,
                    height: Int,
                ) {
                    stopRenderThread()
                    val thread = HaloRenderThread(surface, r, width, height)
                    thread.setPaused(!screenInteractive)
                    renderThread = thread
                    thread.start()
                }

                override fun onSurfaceTextureSizeChanged(
                    surface: SurfaceTexture,
                    width: Int,
                    height: Int,
                ) {
                    renderThread?.resize(width, height)
                }

                override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                    stopRenderThread()
                    return true
                }

                override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
            }
        }

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY
        }

        val lpFlags = WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            overlayType,
            lpFlags,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            // CRITICAL: keep window alpha strictly under Android 12+ maxObscuringOpacityForTouch!
            alpha = computeSafePassThroughAlpha()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        try {
            wm.addView(view, params)
            textureView = view
            renderer = r
            attached = true
        } catch (_: Throwable) {
            attached = false
        }
    }

    private fun stopRenderThread() {
        val t = renderThread
        renderThread = null
        if (t != null) {
            t.requestExit()
            try {
                t.join(500)
            } catch (_: InterruptedException) {
            }
        }
    }

    private fun detachOverlay() {
        stopRenderThread()
        val view = textureView
        if (attached && view != null) {
            try {
                windowManager?.removeViewImmediate(view)
            } catch (_: Throwable) {
            }
        }
        textureView = null
        renderer = null
        attached = false
    }

    override fun onDestroy() {
        detachOverlay()
        try {
            unregisterReceiver(screenReceiver)
        } catch (_: Throwable) {
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /**
     * Lightweight EGL14 OpenGL ES 3.0 render loop bound to the TextureView's SurfaceTexture.
     */
    private class HaloRenderThread(
        private val surfaceTexture: SurfaceTexture,
        private val renderer: EdgeHaloGLRenderer,
        initialWidth: Int,
        initialHeight: Int,
    ) : Thread("YuelengHaloGL") {
        private val running = AtomicBoolean(true)
        private val paused = AtomicBoolean(false)
        @Volatile private var pendingWidth = initialWidth
        @Volatile private var pendingHeight = initialHeight
        @Volatile private var sizeDirty = true

        fun setPaused(p: Boolean) {
            paused.set(p)
        }

        fun resize(w: Int, h: Int) {
            pendingWidth = w.coerceAtLeast(1)
            pendingHeight = h.coerceAtLeast(1)
            sizeDirty = true
        }

        fun requestExit() {
            running.set(false)
            interrupt()
        }

        override fun run() {
            var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
            var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
            var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE

            try {
                eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
                if (eglDisplay == EGL14.EGL_NO_DISPLAY) return
                val version = IntArray(2)
                if (!EGL14.eglInitialize(eglDisplay, version, 0, version, 1)) return

                val attribList = intArrayOf(
                    EGL14.EGL_RED_SIZE, 8,
                    EGL14.EGL_GREEN_SIZE, 8,
                    EGL14.EGL_BLUE_SIZE, 8,
                    EGL14.EGL_ALPHA_SIZE, 8,
                    EGL14.EGL_DEPTH_SIZE, 0,
                    EGL14.EGL_STENCIL_SIZE, 0,
                    EGL14.EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT_KHR,
                    EGL14.EGL_NONE,
                )
                val configs = arrayOfNulls<EGLConfig>(1)
                val numConfigs = IntArray(1)
                if (!EGL14.eglChooseConfig(eglDisplay, attribList, 0, configs, 0, 1, numConfigs, 0) || numConfigs[0] <= 0) {
                    return
                }
                val config = configs[0] ?: return

                val ctxAttribs = intArrayOf(
                    EGL14.EGL_CONTEXT_CLIENT_VERSION, 3,
                    EGL14.EGL_NONE,
                )
                eglContext = EGL14.eglCreateContext(eglDisplay, config, EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
                if (eglContext == EGL14.EGL_NO_CONTEXT) return

                val surfaceAttribs = intArrayOf(EGL14.EGL_NONE)
                eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, config, surfaceTexture, surfaceAttribs, 0)
                if (eglSurface == EGL14.EGL_NO_SURFACE) return

                if (!EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) return

                renderer.onSurfaceCreated()

                while (running.get()) {
                    if (paused.get()) {
                        try {
                            sleep(120)
                        } catch (_: InterruptedException) {
                        }
                        continue
                    }

                    if (sizeDirty) {
                        sizeDirty = false
                        renderer.onSurfaceChanged(pendingWidth, pendingHeight)
                    }

                    val frameStart = System.nanoTime()
                    val drew = renderer.onDrawFrame()
                    EGL14.eglSwapBuffers(eglDisplay, eglSurface)

                    val targetFps = if (!drew) {
                        10f
                    } else if (EdgeHaloTelemetryState.isPlaying) {
                        EdgeHaloTelemetryState.fpsTarget.coerceIn(30f, 60f)
                    } else {
                        24f
                    }
                    val frameBudgetNs = (1_000_000_000L / targetFps.toLong()).coerceIn(14_000_000L, 100_000_000L)
                    val elapsedNs = System.nanoTime() - frameStart
                    val sleepMs = (frameBudgetNs - elapsedNs) / 1_000_000L
                    if (sleepMs > 1L) {
                        try {
                            sleep(sleepMs)
                        } catch (_: InterruptedException) {
                        }
                    }
                }
            } catch (_: Throwable) {
            } finally {
                try {
                    renderer.release()
                } catch (_: Throwable) {
                }
                if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
                    EGL14.eglMakeCurrent(
                        eglDisplay,
                        EGL14.EGL_NO_SURFACE,
                        EGL14.EGL_NO_SURFACE,
                        EGL14.EGL_NO_CONTEXT,
                    )
                    if (eglSurface != EGL14.EGL_NO_SURFACE) {
                        EGL14.eglDestroySurface(eglDisplay, eglSurface)
                    }
                    if (eglContext != EGL14.EGL_NO_CONTEXT) {
                        EGL14.eglDestroyContext(eglDisplay, eglContext)
                    }
                    EGL14.eglTerminate(eglDisplay)
                }
            }
        }
    }
}

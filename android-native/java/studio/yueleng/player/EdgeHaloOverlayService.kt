package studio.yueleng.player

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.PixelFormat
import android.opengl.GLSurfaceView
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.RoundedCorner
import android.view.View
import android.view.WindowManager
import androidx.core.content.ContextCompat

/**
 * 100% Touch-Through Full-Screen Android System Overlay Service (`TYPE_APPLICATION_OVERLAY`).
 * Wraps the physical display perimeter (including notch/cutout & rounded corners) with the
 * OpenGL ES 3.0 reactive prismatic edge halo.
 */
class EdgeHaloOverlayService : Service() {
    companion object {
        const val ACTION_SHOW = "studio.yueleng.player.HALO_SHOW"
        const val ACTION_HIDE = "studio.yueleng.player.HALO_HIDE"
    }

    private var windowManager: WindowManager? = null
    private var glView: GLSurfaceView? = null
    private var renderer: EdgeHaloGLRenderer? = null
    private var attached = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> glView?.onPause()
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    if (attached && EdgeHaloTelemetryState.targetVisible) {
                        glView?.onResume()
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

    private fun attachOverlay() {
        if (attached) {
            glView?.visibility = View.VISIBLE
            glView?.onResume()
            return
        }

        val wm = windowManager ?: return
        val r = EdgeHaloGLRenderer(this)
        val view = GLSurfaceView(this).apply {
            setEGLContextClientVersion(3)
            setEGLConfigChooser(8, 8, 8, 8, 0, 0)
            holder.setFormat(PixelFormat.TRANSLUCENT)
            setZOrderOnTop(true)
            setRenderer(r)
            renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
            isClickable = false
            isFocusable = false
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
        }

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_SYSTEM_OVERLAY
        }

        val lpFlags = WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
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
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        try {
            wm.addView(view, params)
            glView = view
            renderer = r
            attached = true
            view.onResume()
        } catch (_: Throwable) {
            attached = false
        }
    }

    private fun detachOverlay() {
        val view = glView
        if (attached && view != null) {
            try {
                view.onPause()
                windowManager?.removeViewImmediate(view)
            } catch (_: Throwable) {
            }
        }
        glView = null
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
}

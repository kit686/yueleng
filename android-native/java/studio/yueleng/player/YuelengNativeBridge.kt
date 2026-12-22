package studio.yueleng.player

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicBoolean

object EdgeHaloTelemetryState {
    private val lock = Any()
    private val spectrum = FloatArray(64)
    private val primary = floatArrayOf(0.06f, 0.08f, 0.16f)
    private val secondary = floatArrayOf(0.32f, 0.56f, 0.94f)
    private val accent = floatArrayOf(0.64f, 0.88f, 1.0f)

    @Volatile var bass: Float = 0.08f
    @Volatile var mid: Float = 0.06f
    @Volatile var treble: Float = 0.05f
    @Volatile var bloom: Float = 0.15f
    @Volatile var beatKick: Float = 0.0f
    @Volatile var snareSnap: Float = 0.0f
    @Volatile var intensity: Float = 0.62f
    @Volatile var style: Float = 0.0f
    @Volatile var isPlaying: Boolean = false
    @Volatile var fpsTarget: Float = 60f
    @Volatile var targetVisible: Boolean = false

    fun updateFromFlatArray(data: FloatArray) {
        if (data.size < 82) return
        synchronized(lock) {
            System.arraycopy(data, 0, spectrum, 0, 64)
            primary[0] = data[64]
            primary[1] = data[65]
            primary[2] = data[66]
            secondary[0] = data[67]
            secondary[1] = data[68]
            secondary[2] = data[69]
            accent[0] = data[70]
            accent[1] = data[71]
            accent[2] = data[72]
        }
        bass = data[73]
        mid = data[74]
        treble = data[75]
        bloom = data[76]
        intensity = data[77].coerceIn(0.05f, 1.0f)
        style = data[78]
        isPlaying = data[79] > 0.5f
        fpsTarget = data[80].coerceIn(24f, 60f)
        if (data.size >= 84) {
            beatKick = data[82].coerceIn(0f, 1f)
            snareSnap = data[83].coerceIn(0f, 1f)
        }
    }

    fun copyInto(
        specOut: FloatArray,
        priOut: FloatArray,
        secOut: FloatArray,
        accOut: FloatArray,
    ) {
        synchronized(lock) {
            System.arraycopy(spectrum, 0, specOut, 0, 64)
            System.arraycopy(primary, 0, priOut, 0, 3)
            System.arraycopy(secondary, 0, secOut, 0, 3)
            System.arraycopy(accent, 0, accOut, 0, 3)
        }
    }
}

object YuelengNativeBridge {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val initialized = AtomicBoolean(false)
    @Volatile private var appContext: Context? = null
    @Volatile private var activityRef: WeakReference<Activity>? = null
    @Volatile var haloCurrentlyShowing: Boolean = false

    const val REQ_CODE_MEDIA_PERMS = 1042
    const val REQ_CODE_CAMERA_PERM = 1043

    // Native Rust JNI entrypoints (MUST be @JvmStatic so Rust receives jclass!)
    @JvmStatic external fun nativeInitBridge()
    @JvmStatic external fun nativeMediaAction(action: Int)
    @JvmStatic external fun nativeOnAppForegroundChanged(isForeground: Boolean)
    @JvmStatic external fun nativeToggleHaloFromTile()

    fun attachActivity(activity: Activity) {
        appContext = activity.applicationContext
        activityRef = WeakReference(activity)
    }

    fun initBridgeSafe() {
        if (initialized.compareAndSet(false, true)) {
            try {
                nativeInitBridge()
            } catch (_: Throwable) {
                initialized.set(false)
            }
        }
    }

    fun safeMediaAction(action: Int) {
        if (!initialized.get()) return
        try {
            nativeMediaAction(action)
        } catch (_: Throwable) {
        }
    }

    fun safeForegroundChanged(isForeground: Boolean) {
        if (!initialized.get()) return
        try {
            nativeOnAppForegroundChanged(isForeground)
        } catch (_: Throwable) {
        }
    }

    fun safeToggleHaloFromTile() {
        if (!initialized.get()) return
        try {
            nativeToggleHaloFromTile()
        } catch (_: Throwable) {
        }
    }

    // ==================== Methods Invoked by Rust via JNI ====================

    @JvmStatic
    fun hasOverlayPermission(): Boolean {
        val ctx = appContext ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(ctx)
        } else {
            true
        }
    }

    @JvmStatic
    fun hasAudioPermission(): Boolean {
        val ctx = appContext ?: return false
        val perm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Manifest.permission.READ_MEDIA_AUDIO
        } else {
            Manifest.permission.READ_EXTERNAL_STORAGE
        }
        return ContextCompat.checkSelfPermission(ctx, perm) == PackageManager.PERMISSION_GRANTED
    }

    @JvmStatic
    fun requestOverlayPermission() {
        val ctx = activityRef?.get() ?: appContext ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            mainHandler.post {
                try {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:${ctx.packageName}"),
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    ctx.startActivity(intent)
                } catch (_: Throwable) {
                }
            }
        }
    }

    @JvmStatic
    fun requestAudioPermission() {
        val act = activityRef?.get() ?: return
        mainHandler.post {
            val perms = mutableListOf<String>()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                perms.add(Manifest.permission.READ_MEDIA_AUDIO)
                perms.add(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                perms.add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
            ActivityCompat.requestPermissions(act, perms.toTypedArray(), REQ_CODE_MEDIA_PERMS)
        }
    }

    @JvmStatic
    fun requestCameraPermission() {
        val act = activityRef?.get() ?: return
        mainHandler.post {
            try {
                ActivityCompat.requestPermissions(
                    act,
                    arrayOf(Manifest.permission.CAMERA),
                    REQ_CODE_CAMERA_PERM,
                )
            } catch (_: Throwable) {
            }
        }
    }

    @JvmStatic
    fun openExternalUrl(url: String): Boolean {
        val ctx = activityRef?.get() ?: appContext ?: return false
        val trimmed = url.trim()
        if (trimmed.isEmpty()) return false
        mainHandler.post {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(trimmed)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                ctx.startActivity(intent)
            } catch (_: Throwable) {
            }
        }
        return true
    }

    @JvmStatic
    fun setHaloVisible(show: Boolean, styleIdx: Int, intensity: Float): Boolean {
        val ctx = appContext ?: return false
        EdgeHaloTelemetryState.style = styleIdx.toFloat()
        EdgeHaloTelemetryState.intensity = intensity.coerceIn(0.05f, 1.0f)

        if (show && !hasOverlayPermission()) {
            EdgeHaloTelemetryState.targetVisible = false
            haloCurrentlyShowing = false
            return false
        }

        EdgeHaloTelemetryState.targetVisible = show
        haloCurrentlyShowing = show

        mainHandler.post {
            try {
                val intent = Intent(ctx, EdgeHaloOverlayService::class.java).apply {
                    action = if (show) {
                        EdgeHaloOverlayService.ACTION_SHOW
                    } else {
                        EdgeHaloOverlayService.ACTION_HIDE
                    }
                }
                ctx.startService(intent)
            } catch (_: Throwable) {
                haloCurrentlyShowing = false
            }
        }
        return show
    }

    @JvmStatic
    fun updateHaloConfig(
        enabled: Boolean,
        autoBackground: Boolean,
        styleIdx: Int,
        intensity: Float,
        showToast: Boolean,
    ) {
        EdgeHaloTelemetryState.style = styleIdx.toFloat()
        EdgeHaloTelemetryState.intensity = intensity.coerceIn(0.05f, 1.0f)
        if (!enabled && haloCurrentlyShowing) {
            setHaloVisible(false, styleIdx, intensity)
        }
        val _unused = autoBackground || showToast
    }

    @JvmStatic
    fun onTelemetry(data: FloatArray) {
        EdgeHaloTelemetryState.updateFromFlatArray(data)
    }

    @JvmStatic
    fun updatePlaybackNotification(
        title: String,
        artist: String,
        album: String,
        isPlaying: Boolean,
        coverPath: String,
    ) {
        val ctx = appContext ?: return
        mainHandler.post {
            try {
                val intent = Intent(ctx, PlaybackForegroundService::class.java).apply {
                    action = PlaybackForegroundService.ACTION_UPDATE
                    putExtra(PlaybackForegroundService.EXTRA_TITLE, title)
                    putExtra(PlaybackForegroundService.EXTRA_ARTIST, artist)
                    putExtra(PlaybackForegroundService.EXTRA_ALBUM, album)
                    putExtra(PlaybackForegroundService.EXTRA_IS_PLAYING, isPlaying)
                    putExtra(PlaybackForegroundService.EXTRA_COVER_PATH, coverPath)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ContextCompat.startForegroundService(ctx, intent)
                } else {
                    ctx.startService(intent)
                }
            } catch (_: Throwable) {
            }
        }
    }
}

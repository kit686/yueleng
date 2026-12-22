package studio.yueleng.player

import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Preload libc++_shared explicitly before Tauri/Rust loads liblume_desktop_lib.so
        // so Oboe C++ runtime symbols resolve cleanly across all Android API 24-36 linkers.
        try {
            System.loadLibrary("c++_shared")
        } catch (_: Throwable) {
        }
        try {
            enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
                navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            )
        } catch (_: Throwable) {
        }
        YuelengNativeBridge.attachActivity(this)
        super.onCreate(savedInstanceState)
        YuelengNativeBridge.initBridgeSafe()
    }

    override fun onStart() {
        super.onStart()
        YuelengNativeBridge.attachActivity(this)
        YuelengNativeBridge.initBridgeSafe()
        YuelengNativeBridge.safeForegroundChanged(true)
    }

    override fun onResume() {
        super.onResume()
        YuelengNativeBridge.safeForegroundChanged(true)
    }

    override fun onStop() {
        super.onStop()
        YuelengNativeBridge.safeForegroundChanged(false)
    }
}

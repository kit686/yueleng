package studio.yueleng.player

import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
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

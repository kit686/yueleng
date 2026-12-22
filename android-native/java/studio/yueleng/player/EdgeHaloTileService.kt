package studio.yueleng.player

import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi

/**
 * Android Quick Settings Tile ("乐棱光圈") to toggle the system-wide edge halo
 * directly from the pull-down notification shade.
 */
@RequiresApi(Build.VERSION_CODES.N)
class EdgeHaloTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        syncTileVisual()
    }

    override fun onClick() {
        super.onClick()
        if (!YuelengNativeBridge.hasOverlayPermission()) {
            YuelengNativeBridge.requestOverlayPermission()
            return
        }
        YuelengNativeBridge.safeToggleHaloFromTile()
        syncTileVisual()
    }

    private fun syncTileVisual() {
        val tile = qsTile ?: return
        tile.label = "乐棱光圈"
        tile.state = if (YuelengNativeBridge.haloCurrentlyShowing) {
            Tile.STATE_ACTIVE
        } else {
            Tile.STATE_INACTIVE
        }
        tile.updateTile()
    }
}

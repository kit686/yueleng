package studio.yueleng.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.os.Build
import android.os.IBinder
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import java.io.File

/**
 * Foreground Media Playback Service for 乐棱 Android.
 * Keeps Rust Symphonia/Oboe playback + 60Hz FFT telemetry + Edge Halo Overlay alive smoothly
 * in the background and exposes rich lockscreen & shade media transport controls.
 */
class PlaybackForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "yueleng_playback_channel"
        const val NOTIF_ID = 202601
        const val ACTION_UPDATE = "studio.yueleng.player.PLAYBACK_UPDATE"
        const val ACTION_PREV = "studio.yueleng.player.MEDIA_PREV"
        const val ACTION_TOGGLE = "studio.yueleng.player.MEDIA_TOGGLE"
        const val ACTION_NEXT = "studio.yueleng.player.MEDIA_NEXT"

        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_ALBUM = "album"
        const val EXTRA_IS_PLAYING = "is_playing"
        const val EXTRA_COVER_PATH = "cover_path"
    }

    private var mediaSession: MediaSessionCompat? = null
    private var currentTitle = "乐棱"
    private var currentArtist = "沉浸式音乐播放器"
    private var currentAlbum = ""
    private var currentPlaying = false
    private var currentCoverPath = ""

    override fun onCreate() {
        super.onCreate()
        createChannel()
        mediaSession = MediaSessionCompat(this, "YuelengMediaSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = YuelengNativeBridge.safeMediaAction(1)
                override fun onPause() = YuelengNativeBridge.safeMediaAction(2)
                override fun onSkipToNext() = YuelengNativeBridge.safeMediaAction(3)
                override fun onSkipToPrevious() = YuelengNativeBridge.safeMediaAction(4)
                override fun onStop() = YuelengNativeBridge.safeMediaAction(5)
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PREV -> {
                updateSessionAndNotification()
                YuelengNativeBridge.safeMediaAction(4)
            }
            ACTION_TOGGLE -> {
                updateSessionAndNotification()
                YuelengNativeBridge.safeMediaAction(0)
            }
            ACTION_NEXT -> {
                updateSessionAndNotification()
                YuelengNativeBridge.safeMediaAction(3)
            }
            else -> {
                currentTitle = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: currentTitle
                currentArtist = intent?.getStringExtra(EXTRA_ARTIST)?.takeIf { it.isNotBlank() } ?: currentArtist
                currentAlbum = intent?.getStringExtra(EXTRA_ALBUM) ?: currentAlbum
                currentPlaying = intent?.getBooleanExtra(EXTRA_IS_PLAYING, currentPlaying) ?: currentPlaying
                currentCoverPath = intent?.getStringExtra(EXTRA_COVER_PATH) ?: currentCoverPath
                updateSessionAndNotification()
            }
        }
        return START_STICKY
    }

    private fun updateSessionAndNotification() {
        val coverBmp = currentCoverPath.takeIf { it.isNotBlank() && File(it).exists() }?.let {
            try {
                BitmapFactory.decodeFile(it)
            } catch (_: Throwable) {
                null
            }
        }

        val state = if (currentPlaying) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED
        mediaSession?.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or
                        PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackStateCompat.ACTION_STOP,
                )
                .setState(state, PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, 1.0f)
                .build(),
        )

        val metaBuilder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
        if (coverBmp != null) {
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, coverBmp)
        }
        mediaSession?.setMetadata(metaBuilder.build())

        val notif = buildNotification(coverBmp)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
                )
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: Throwable) {
        }
    }

    private fun buildNotification(coverBmp: android.graphics.Bitmap?): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val prevPi = serviceActionPi(1, ACTION_PREV)
        val togglePi = serviceActionPi(2, ACTION_TOGGLE)
        val nextPi = serviceActionPi(3, ACTION_NEXT)

        val playPauseIcon = if (currentPlaying) R.drawable.ic_media_pause else R.drawable.ic_media_play
        val playPauseLabel = if (currentPlaying) "暂停" else "播放"

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_halo_tile)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSubText(currentAlbum.takeIf { it.isNotBlank() })
            .setLargeIcon(coverBmp)
            .setContentIntent(contentPi)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(currentPlaying)
            .setOnlyAlertOnce(true)
            .addAction(R.drawable.ic_media_prev, "上一首", prevPi)
            .addAction(playPauseIcon, playPauseLabel, togglePi)
            .addAction(R.drawable.ic_media_next, "下一首", nextPi)
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession?.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2),
            )
            .build()
    }

    private fun serviceActionPi(reqCode: Int, action: String): PendingIntent {
        val intent = Intent(this, PlaybackForegroundService::class.java).apply {
            this.action = action
        }
        return PendingIntent.getService(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                CHANNEL_ID,
                "乐棱音乐播放",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "保持后台音乐播放与屏幕声纹光圈实时响应"
                setShowBadge(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    override fun onDestroy() {
        mediaSession?.isActive = false
        mediaSession?.release()
        mediaSession = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}

package com.marginplayer.app

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps Margin alive while the music plays with the screen off or the app in the
 * background ("foreground service"), and shows the notification with the
 * controls. The buttons of that notification come back here.
 */
class PlaybackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val playback = Playback.instance
        if (playback == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        when (intent?.action) {
            ACTION_PLAY_PAUSE -> playback.notificationButton("playpause")
            ACTION_NEXT -> playback.notificationButton("next")
            ACTION_PREV -> playback.notificationButton("prev")
        }
        val notification = playback.buildNotification()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(Playback.NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(Playback.NOTIFICATION_ID, notification)
        }
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // the app was swiped away from the recent apps: stop
        stopSelf()
    }

    companion object {
        const val ACTION_PLAY_PAUSE = "com.marginplayer.app.PLAY_PAUSE"
        const val ACTION_NEXT = "com.marginplayer.app.NEXT"
        const val ACTION_PREV = "com.marginplayer.app.PREV"
    }
}

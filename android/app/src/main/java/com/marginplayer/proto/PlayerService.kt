package com.marginplayer.proto

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.media.app.NotificationCompat.MediaStyle

/**
 * Prototype: plays one song from YouTube Music in a hidden WebView (like the
 * desktop app's hidden window) inside a foreground service, and records whether
 * it keeps playing while the screen is off. No tricks: if YouTube pauses the
 * music in the background, the prototype just reports it.
 */
class PlayerService : Service() {

    companion object {
        const val ACTION_PLAY = "com.marginplayer.proto.PLAY"
        const val ACTION_TOGGLE = "com.marginplayer.proto.TOGGLE"
        const val ACTION_STOP = "com.marginplayer.proto.STOP"

        const val VIDEO_ID = "X1rnIBLtNPw"
        const val TITLE = "Took Her To The O"
        const val ARTIST = "King Von"

        private const val CHANNEL = "playback"
        private const val NOTIF_ID = 1

        /** Read by the screen to show what's happening. */
        @Volatile var status: String = "Stopped"
        @Volatile var screenOffResult: String = ""
        @Volatile var running = false
    }

    private val main = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private lateinit var session: MediaSessionCompat
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    private var position = 0.0
    private var duration = 0.0
    private var paused = true
    private var visibility = "?"
    private var lastNotified = 0L

    // screen-off test: where the song was when the screen went off
    private var offAtClock = 0L
    private var offAtPosition = 0.0
    private var offPausedSeen = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    offAtClock = SystemClock.elapsedRealtime()
                    offAtPosition = position
                    offPausedSeen = false
                }
                Intent.ACTION_SCREEN_ON -> if (offAtClock > 0) {
                    val offFor = (SystemClock.elapsedRealtime() - offAtClock) / 1000.0
                    val played = position - offAtPosition
                    val ok = played > offFor * 0.8 || (duration > 0 && position >= duration - 2)
                    screenOffResult = if (ok) {
                        "Screen off ${fmt(offFor)}: the music kept playing (${fmt(played)} played) ✔"
                    } else {
                        "Screen off ${fmt(offFor)}: only ${fmt(maxOf(0.0, played))} played, the music stopped ✘" +
                            if (offPausedSeen) " (YouTube paused it)" else ""
                    }
                    offAtClock = 0
                    refresh(force = true)
                }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW)
        )

        session = MediaSessionCompat(this, "MarginProto").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = toggle()
                override fun onPause() = toggle()
                override fun onStop() = stopAll()
            })
            setMetadata(
                MediaMetadataCompat.Builder()
                    .putString(MediaMetadataCompat.METADATA_KEY_TITLE, TITLE)
                    .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, ARTIST)
                    .build()
            )
            isActive = true
        }

        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
            },
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE -> toggle()
            ACTION_STOP -> stopAll()
            else -> start()
        }
        return START_NOT_STICKY
    }

    private fun start() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_ID, notification)
        }
        running = true
        holdLocks()
        if (webView == null) createPlayer()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createPlayer() {
        status = "Loading YouTube Music…"
        // skip the EU cookie consent page, like the desktop app
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setCookie(
                "https://www.youtube.com",
                "SOCS=CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJmciACGgYIgLC_pwY; Domain=.youtube.com; Path=/; Secure"
            )
            flush()
        }
        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(Bridge(), "MarginBridge")
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    view.evaluateJavascript(PAGE_SCRIPT, null)
                }
            }
            loadUrl("https://music.youtube.com/watch?v=$VIDEO_ID")
        }
    }

    private fun toggle() {
        webView?.evaluateJavascript(
            "(function(){var v=document.querySelector('video');if(v){if(v.paused){v.play()}else{v.pause()}}})()",
            null
        )
    }

    private fun stopAll() {
        running = false
        status = "Stopped"
        webView?.apply {
            loadUrl("about:blank")
            destroy()
        }
        webView = null
        releaseLocks()
        session.isActive = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    @SuppressLint("WakelockTimeout")
    private fun holdLocks() {
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MarginProto:playback")
                .apply { acquire() }
        }
        if (wifiLock == null) {
            @Suppress("DEPRECATION")
            wifiLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
                .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "MarginProto:wifi")
                .apply { acquire() }
        }
    }

    private fun releaseLocks() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        wifiLock?.takeIf { it.isHeld }?.release()
        wifiLock = null
    }

    /** Called by the page every second. */
    inner class Bridge {
        @JavascriptInterface
        fun state(pos: Double, dur: Double, isPaused: Boolean, vis: String) {
            main.post {
                position = if (pos >= 0) pos else 0.0
                duration = dur
                if (offAtClock > 0 && isPaused && !paused) offPausedSeen = true
                paused = isPaused
                visibility = vis
                status = when {
                    pos < 0 -> "Waiting for the player…"
                    isPaused -> "Paused  ${fmt(position)} / ${fmt(duration)}  (page: $vis)"
                    else -> "Playing  ${fmt(position)} / ${fmt(duration)}  (page: $vis)"
                }
                refresh()
            }
        }
    }

    private fun refresh(force: Boolean = false) {
        val now = SystemClock.elapsedRealtime()
        if (!force && now - lastNotified < 2000) return
        lastNotified = now
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_STOP
                )
                .setState(
                    if (paused) PlaybackStateCompat.STATE_PAUSED else PlaybackStateCompat.STATE_PLAYING,
                    (position * 1000).toLong(),
                    if (paused) 0f else 1f
                )
                .build()
        )
        if (running) getSystemService(NotificationManager::class.java).notify(NOTIF_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val toggleIntent = PendingIntent.getService(
            this, 1, Intent(this, PlayerService::class.java).setAction(ACTION_TOGGLE), flags
        )
        val stopIntent = PendingIntent.getService(
            this, 2, Intent(this, PlayerService::class.java).setAction(ACTION_STOP), flags
        )
        val openIntent = PendingIntent.getActivity(
            this, 3, Intent(this, MainActivity::class.java), flags
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("$TITLE · $ARTIST")
            .setContentText(screenOffResult.ifEmpty { status })
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(
                if (paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause,
                if (paused) "Play" else "Pause",
                toggleIntent
            )
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopIntent)
            .setStyle(MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1))
            .build()
    }

    override fun onDestroy() {
        unregisterReceiver(screenReceiver)
        session.release()
        releaseLocks()
        webView?.destroy()
        running = false
        super.onDestroy()
    }

    private fun fmt(seconds: Double): String {
        val s = maxOf(0, seconds.toInt())
        return "%d:%02d".format(s / 60, s % 60)
    }
}

/**
 * Runs in the YouTube Music page: starts the song once, then reports the
 * player's state every second. It never restarts the music on its own after
 * it started, so the test shows what YouTube really does in the background.
 */
private const val PAGE_SCRIPT = """
(function () {
  if (window.__marginProto) return;
  window.__marginProto = true;
  var started = false, tries = 0;
  setInterval(function () {
    var v = document.querySelector('video');
    if (!v) { MarginBridge.state(-1, 0, true, document.visibilityState); return; }
    if (!started && tries < 30) {
      tries++;
      if (!v.paused && v.currentTime > 0) started = true;
      else v.play().catch(function () {});
    }
    MarginBridge.state(v.currentTime || 0, isFinite(v.duration) ? v.duration : 0, v.paused, document.visibilityState);
  }, 1000);
})();
"""

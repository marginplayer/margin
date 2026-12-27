package com.marginplayer.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.view.ViewGroup
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.URL
import java.util.concurrent.Executors

/** A song as the interface describes it (see `Track` in src/types.ts). */
data class QueueTrack(
    val videoId: String,
    val title: String,
    val artist: String,
    val album: String?,
    val duration: Double,
    val artwork: String,
) {
    companion object {
        fun from(value: Any?): QueueTrack? {
            val d = value as? JSONObject ?: return null
            val id = d.optString("videoId").takeIf { it.isNotEmpty() } ?: return null
            val hd = d.optString("thumbnailHd")
            return QueueTrack(
                videoId = id,
                title = d.optString("title"),
                artist = d.optString("artist"),
                album = if (d.has("album") && !d.isNull("album")) d.optString("album") else null,
                duration = d.optDouble("duration", 0.0).takeIf { it.isFinite() } ?: 0.0,
                artwork = hd.ifEmpty { d.optString("thumbnail") },
            )
        }
    }
}

/**
 * Glue between the interface, the hidden player and Android: the notification
 * and lock screen controls (media session), audio focus, the service that keeps
 * the app alive with the screen off, and the queue while the app is in the
 * background. Same logic as ios/Margin/Playback.swift.
 *
 * While the app is in front, the interface owns the queue: it gets every player
 * state and decides what plays next. In the background this class moves on to
 * the next song itself (from the list the interface sent with `setQueue`) and,
 * back in front, tells the interface which song it is on (`nativeAdvance`).
 */
class Playback(private val context: Context, container: ViewGroup) {
    val player = HiddenPlayer(context, container)
    /** Your Files: the user's own audio files, played without the YouTube page */
    val local = LocalPlayer(context)
    var files: LocalFiles? = null
    /** the current song is one of the user's files */
    private var usingLocal = false
    /** Sends an event to the interface: name, JSON-friendly payload */
    var emit: ((String, Any?) -> Unit)? = null

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val session = MediaSessionCompat(context, "Margin")
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val wakeLock = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Margin:playback").apply { setReferenceCounted(false) }
    @Suppress("DEPRECATION")
    private val wifiLock = (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
        .createWifiLock(
            if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF,
            "Margin:playback"
        ).apply { setReferenceCounted(false) }

    private var current: QueueTrack? = null
    private var upNext = ArrayList<QueueTrack>()
    private val history = ArrayList<QueueTrack>()
    private var repeatOne = false

    private var inBackground = false
    /** Song this class moved on to in the background; the interface hasn't caught up yet */
    private var advancedTo: String? = null
    /** Latest player state not sent to the interface (while in the background) */
    private var pendingState: JSONObject? = null

    private var position = 0.0
    private var duration = 0.0
    private var isPlaying = false
    private var lastStateUpdate = 0L
    private var lastRemoteCommand = 0L
    private var backgroundAt = 0L
    private var backgroundReports = 0
    private var lastBackgroundLog = 0L

    private var hasFocus = false
    private var focusRequestedAt = 0L
    private var resumeOnFocus = false
    private var serviceStarted = false

    private var artwork: Bitmap? = null
    private var artworkFor: String? = null
    private var artworkLoading: String? = null
    private var shownNotification: String? = null

    private val focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
        )
        .setOnAudioFocusChangeListener({ change -> onFocusChange(change) }, main)
        .build()

    /** Headphones unplugged / Bluetooth disconnected: pause, like every music app. */
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) {
            if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                DebugLog.add("audio: headphones disconnected, pausing")
                pause()
            }
        }
    }

    init {
        instance = this
        // only the player of the current song speaks
        player.onState = { if (!usingLocal) playerState(it) }
        local.onState = { if (usingLocal) playerState(it) }
        player.onMediaKey = { pageMediaKey(it) }
        player.attach()

        session.setCallback(object : MediaSessionCompat.Callback() {
            override fun onPlay() { remote("play"); play() }
            override fun onPause() { remote("pause"); pause() }
            override fun onSkipToNext() { remote("next"); mediaKey("next") }
            override fun onSkipToPrevious() { remote("prev"); mediaKey("prev") }
            override fun onSeekTo(pos: Long) { seek(pos / 1000.0) }
        })
        session.isActive = true

        ContextCompat.registerReceiver(
            context, noisy, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED
        )
        createChannel()
        player.warmUp()
    }

    fun release() {
        instance = null
        try { context.unregisterReceiver(noisy) } catch (_: Exception) {}
        audio.abandonAudioFocusRequest(focusRequest)
        if (wakeLock.isHeld) wakeLock.release()
        if (wifiLock.isHeld) wifiLock.release()
        session.isActive = false
        session.release()
        context.stopService(Intent(context, PlaybackService::class.java))
        player.destroy()
        local.stop()
    }

    // ---- the two players: YouTube page, or one of the user's files ---------------

    private fun engLoad(videoId: String) {
        if (videoId.startsWith("local:")) {
            if (!usingLocal) player.pause()
            usingLocal = true
            val uri = files?.uriOf(videoId)
            if (uri == null) {
                DebugLog.add("local: $videoId isn't in Your Files any more")
                local.stop()
                playerState(JSONObject().put("isPlaying", false))
                return
            }
            local.load(uri)
        } else {
            if (usingLocal) local.stop()
            usingLocal = false
            player.load(videoId)
        }
    }

    private fun engPlay() = if (usingLocal) local.play() else player.play()
    private fun engPause() = if (usingLocal) local.pause() else player.pause()
    private fun engSeek(seconds: Double) = if (usingLocal) local.seek(seconds) else player.seek(seconds)

    fun setVolume(value: Double) {
        player.setVolume(value)
        local.setVolume(value)
    }

    fun setMuted(value: Boolean) {
        player.setMuted(value)
        local.setMuted(value)
    }

    fun setEffects(value: JSONObject) {
        player.setEffects(value)
        local.setEffects(value)
    }

    // ---- from the interface -------------------------------------------------

    fun uiReady() {
        pendingState?.let { emit?.invoke("playerState", it) }
        pendingState = null
    }

    fun load(videoId: String) {
        if (advancedTo == videoId) {
            // the interface catching up with a song already playing
            advancedTo = null
            return
        }
        advancedTo = null
        position = 0.0
        duration = 0.0
        requestFocus()
        engLoad(videoId)
    }

    fun play() {
        requestFocus()
        engPlay()
    }

    fun pause() {
        engPause()
    }

    fun togglePlayPause() {
        if (isPlaying) pause() else play()
    }

    fun seek(seconds: Double) {
        position = seconds
        engSeek(seconds)
        updateSession(force = true)
    }

    fun setQueue(args: JSONObject) {
        val newCurrent = QueueTrack.from(args.opt("current"))
        val old = current
        if (old != null && old.videoId != newCurrent?.videoId) {
            history.add(old)
            while (history.size > 50) history.removeAt(0)
        }
        current = newCurrent
        val list = args.optJSONArray("upNext") ?: JSONArray()
        upNext = ArrayList((0 until list.length()).mapNotNull { QueueTrack.from(list.opt(it)) })
        repeatOne = args.optBoolean("repeatOne", false)
        updateSession(force = true)
    }

    // ---- app in front / in the background ---------------------------------------

    fun enterBackground() {
        inBackground = true
        backgroundAt = SystemClock.elapsedRealtime()
        backgroundReports = 0
        DebugLog.add("app: background (${if (isPlaying) "playing" else "not playing"} at ${position.toInt()}s)")
    }

    fun enterForeground() {
        if (!inBackground) return
        inBackground = false
        DebugLog.add(
            "app: foreground, $backgroundReports player reports while in background" +
                (advancedTo?.let { ", moved on to $it" } ?: "")
        )
        advancedTo?.let { emit?.invoke("nativeAdvance", it) }
        pendingState?.let { emit?.invoke("playerState", it) }
        pendingState = null
    }

    // ---- from the hidden player ---------------------------------------------

    private fun playerState(s: JSONObject) {
        val ended = s.optBoolean("ended", false)
        val playing = s.optBoolean("isPlaying", false)
        val state = JSONObject()
            .put("currentTime", s.optDouble("currentTime", 0.0).takeIf { it.isFinite() } ?: 0.0)
            .put("duration", s.optDouble("duration", 0.0).takeIf { it.isFinite() } ?: 0.0)
            .put("isPlaying", playing)
            .put("isBuffering", s.optBoolean("isBuffering", false))
            .put("ended", ended)
        position = state.getDouble("currentTime")
        state.getDouble("duration").let { if (it > 0) duration = it }
        val playingChanged = playing != isPlaying
        isPlaying = playing
        if (playingChanged) {
            DebugLog.add("player: ${if (playing) "playing" else "paused"} at ${position.toInt()}s${if (inBackground) " (background)" else ""}")
            keepAwake(playing)
            if (playing) startService()
        }
        updateSession(force = playingChanged)

        if (inBackground) {
            backgroundReports++
            val now = SystemClock.elapsedRealtime()
            if (now - lastBackgroundLog > 10_000) {
                lastBackgroundLog = now
                DebugLog.add("background: page alive, $backgroundReports reports, at ${position.toInt()}s, ${if (playing) "playing" else "not playing"}")
            }
            if (ended) {
                DebugLog.add("background: song ended, moving on by itself")
                advance()
            } else {
                pendingState = state
            }
            return
        }
        emit?.invoke("playerState", state)
    }

    // ---- queue while in the background -------------------------------------------

    /** Next song without the interface (end of a song, or "next" in the notification). */
    private fun advance() {
        if (repeatOne) {
            engSeek(0.0)
            engPlay()
            return
        }
        if (upNext.isEmpty()) return
        val next = upNext.removeAt(0)
        current?.let { history.add(it) }
        current = next
        startNative(next)
    }

    private fun goBack() {
        if (position > 3 || history.isEmpty()) {
            seek(0.0)
            return
        }
        val previous = history.removeAt(history.size - 1)
        current?.let { upNext.add(0, it) }
        current = previous
        startNative(previous)
    }

    private fun startNative(track: QueueTrack) {
        advancedTo = track.videoId
        pendingState = null
        position = 0.0
        duration = track.duration
        engLoad(track.videoId)
        updateSession(force = true)
    }

    // ---- buttons: notification, lock screen, headphones -------------------------

    private fun remote(key: String) {
        lastRemoteCommand = SystemClock.elapsedRealtime()
        DebugLog.add("remote: $key")
    }

    /** From the notification's buttons (through PlaybackService). */
    fun notificationButton(key: String) {
        remote(key)
        when (key) {
            "playpause" -> togglePlayPause()
            else -> mediaKey(key)
        }
    }

    /** Buttons that went to the YouTube page's media session instead of ours. */
    private fun pageMediaKey(key: String) {
        val now = SystemClock.elapsedRealtime()
        DebugLog.add("page media session: $key${if (inBackground) " (background)" else ""}")
        // the same press can reach both: ours already handled it
        if (now - lastRemoteCommand < 600) return
        // leaving the app can send a "pause" to the page: that's not the user
        if (inBackground && key == "pause" && now - backgroundAt < 3000) {
            DebugLog.add("ignored: pause right after leaving the app")
            return
        }
        when (key) {
            "play" -> play()
            "pause" -> pause()
            "playpause" -> togglePlayPause()
            else -> mediaKey(key)
        }
    }

    private fun mediaKey(key: String) {
        if (!inBackground) {
            emit?.invoke("mediaKey", key)
        } else if (key == "next") {
            advance()
        } else if (key == "prev") {
            goBack()
        }
    }

    // ---- audio focus (calls, other apps) ----------------------------------------

    private fun requestFocus() {
        if (hasFocus) return
        focusRequestedAt = SystemClock.elapsedRealtime()
        hasFocus = audio.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        DebugLog.add("audio focus ${if (hasFocus) "granted" else "refused"}")
    }

    private fun onFocusChange(change: Int) {
        val sinceRequest = SystemClock.elapsedRealtime() - focusRequestedAt
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                hasFocus = true
                DebugLog.add("audio focus back${if (resumeOnFocus) ", resuming" else ""}")
                if (resumeOnFocus) engPlay()
                resumeOnFocus = false
            }
            AudioManager.AUDIOFOCUS_LOSS -> {
                hasFocus = false
                resumeOnFocus = false
                // right after asking for it, the loss may come from our own web page
                if (sinceRequest < 2000) {
                    DebugLog.add("audio focus lost right after asking, not pausing")
                    return
                }
                DebugLog.add("audio focus lost (another app plays), pausing")
                pause()
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                DebugLog.add("audio focus lost for a moment (call, alarm)")
                if (isPlaying) {
                    resumeOnFocus = true
                    engPause()
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> DebugLog.add("audio focus: lowering the volume for a moment")
        }
    }

    private fun keepAwake(playing: Boolean) {
        try {
            if (playing) {
                if (!wakeLock.isHeld) wakeLock.acquire()
                if (!wifiLock.isHeld) wifiLock.acquire()
            } else {
                if (wakeLock.isHeld) wakeLock.release()
                if (wifiLock.isHeld) wifiLock.release()
            }
        } catch (e: Exception) {
            DebugLog.add("wake lock error: ${e.message}")
        }
    }

    // ---- notification and media session -----------------------------------------

    private fun startService() {
        if (serviceStarted) return
        try {
            ContextCompat.startForegroundService(context, Intent(context, PlaybackService::class.java))
            serviceStarted = true
            DebugLog.add("service: started")
        } catch (e: Exception) {
            DebugLog.add("service: could not start: ${e.message}")
        }
    }

    private fun updateSession(force: Boolean) {
        val now = SystemClock.elapsedRealtime()
        if (!force && now - lastStateUpdate < 1000) return
        lastStateUpdate = now

        val actions = PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or PlaybackStateCompat.ACTION_SEEK_TO
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(
                    if (isPlaying) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
                    (position * 1000).toLong(),
                    if (isPlaying) 1f else 0f
                )
                .build()
        )
        if (!force) return

        val track = current
        if (track == null) {
            session.setMetadata(null)
            return
        }
        val meta = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, track.title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, track.artist)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, ((if (duration > 0) duration else track.duration) * 1000).toLong())
        track.album?.let { meta.putString(MediaMetadataCompat.METADATA_KEY_ALBUM, it) }
        if (artworkFor == track.videoId) {
            artwork?.let { meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it) }
        } else {
            loadArtwork(track)
        }
        session.setMetadata(meta.build())
        refreshNotification()
    }

    private fun refreshNotification() {
        if (!serviceStarted) return
        val key = "${current?.videoId}|$isPlaying|${artworkFor == current?.videoId}"
        if (key == shownNotification) return
        shownNotification = key
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, buildNotification())
        } catch (e: SecurityException) {
            // notifications not allowed: the music still plays
        }
    }

    private fun loadArtwork(track: QueueTrack) {
        if (artworkLoading == track.videoId || track.artwork.isEmpty()) return
        artworkLoading = track.videoId
        val file = files?.coverFile(track.artwork)
        io.execute {
            val bitmap = try {
                if (file != null) BitmapFactory.decodeFile(file.path)
                else URL(track.artwork).openStream().use { BitmapFactory.decodeStream(it) }
            } catch (e: Exception) {
                null
            }
            main.post {
                if (bitmap != null && current?.videoId == track.videoId) {
                    artwork = bitmap
                    artworkFor = track.videoId
                    updateSession(force = true)
                }
            }
        }
    }

    private fun createChannel() {
        val channel = NotificationChannel(CHANNEL_ID, "Lecture", NotificationManager.IMPORTANCE_LOW).apply {
            description = "La musique en cours et ses commandes"
            setShowBadge(false)
        }
        (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(channel)
    }

    fun buildNotification(): android.app.Notification {
        val track = current
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        fun button(icon: Int, title: String, action: String, code: Int) = NotificationCompat.Action(
            icon, title,
            PendingIntent.getService(
                context, code,
                Intent(context, PlaybackService::class.java).setAction(action),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        )
        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_margin)
            .setContentTitle(track?.title ?: "Margin")
            .setContentText(track?.artist ?: "")
            .setLargeIcon(if (artworkFor == track?.videoId) artwork else null)
            .setContentIntent(open)
            .setOngoing(isPlaying)
            .setSilent(true)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(button(android.R.drawable.ic_media_previous, "Précédent", PlaybackService.ACTION_PREV, 1))
            .addAction(
                if (isPlaying) button(android.R.drawable.ic_media_pause, "Pause", PlaybackService.ACTION_PLAY_PAUSE, 2)
                else button(android.R.drawable.ic_media_play, "Lecture", PlaybackService.ACTION_PLAY_PAUSE, 2)
            )
            .addAction(button(android.R.drawable.ic_media_next, "Suivant", PlaybackService.ACTION_NEXT, 3))
            .setStyle(
                androidx.media.app.NotificationCompat.MediaStyle()
                    .setMediaSession(session.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .build()
    }

    companion object {
        const val CHANNEL_ID = "playback"
        const val NOTIFICATION_ID = 1
        /** The running instance, for PlaybackService */
        var instance: Playback? = null
            private set
    }
}

package com.marginplayer.app

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/**
 * Plays the user's own files (Your Files) with Android's MediaPlayer, and
 * reports the same states as the hidden YouTube player (HiddenPlayer), so
 * Playback treats both alike: notification, lock screen, queue in the background.
 */
class LocalPlayer(private val context: Context) {
    var onState: ((JSONObject) -> Unit)? = null

    private val main = Handler(Looper.getMainLooper())
    private var mp: MediaPlayer? = null
    private var prepared = false
    private var playWhenReady = false
    private var pendingSeek = -1.0
    private var volume = 1.0
    private var muted = false
    private var speed = 1.0f

    private val ticker = object : Runnable {
        override fun run() {
            report()
            if (mp?.isPlaying == true) main.postDelayed(this, 500)
        }
    }

    fun load(uri: Uri) {
        stop()
        prepared = false
        playWhenReady = true
        pendingSeek = -1.0
        val p = MediaPlayer()
        mp = p
        p.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
        )
        p.setOnPreparedListener {
            if (mp !== it) return@setOnPreparedListener
            prepared = true
            applyVolume()
            applySpeed()
            if (pendingSeek >= 0) it.seekTo((pendingSeek * 1000).toInt())
            pendingSeek = -1.0
            if (playWhenReady) start() else report()
        }
        p.setOnCompletionListener {
            if (mp !== it) return@setOnCompletionListener
            main.removeCallbacks(ticker)
            report(ended = true)
        }
        p.setOnErrorListener { failed, what, extra ->
            if (mp === failed) {
                DebugLog.add("local: can't play this file ($what/$extra)")
                prepared = false
                report()
            }
            true
        }
        p.setOnSeekCompleteListener { if (mp === it) report() }
        try {
            p.setDataSource(context, uri)
            p.prepareAsync()
            report(buffering = true)
        } catch (e: Exception) {
            DebugLog.add("local: can't open the file: ${e.message}")
            report()
        }
    }

    fun play() {
        playWhenReady = true
        if (prepared) start()
    }

    fun pause() {
        playWhenReady = false
        val p = mp ?: return
        if (prepared && p.isPlaying) p.pause()
        main.removeCallbacks(ticker)
        report()
    }

    fun seek(seconds: Double) {
        val p = mp ?: return
        if (prepared) p.seekTo((seconds * 1000).toInt()) else pendingSeek = seconds
    }

    /** Stops and lets go of the file (a YouTube song plays next). */
    fun stop() {
        main.removeCallbacks(ticker)
        mp?.let {
            try { it.release() } catch (_: Exception) {}
        }
        mp = null
        prepared = false
    }

    fun setVolume(value: Double) {
        volume = value.coerceIn(0.0, 1.0)
        applyVolume()
    }

    fun setMuted(value: Boolean) {
        muted = value
        applyVolume()
    }

    /** Only the speed applies to files on the phone (bass, reverb and 8D need the YouTube page). */
    fun setEffects(fx: JSONObject) {
        speed = fx.optDouble("speed", 1.0).toFloat().coerceIn(0.5f, 2f)
        applySpeed()
    }

    private fun start() {
        val p = mp ?: return
        try {
            p.start()
            applySpeed()
        } catch (e: Exception) {
            DebugLog.add("local: can't start: ${e.message}")
        }
        main.removeCallbacks(ticker)
        main.post(ticker)
    }

    private fun applyVolume() {
        val v = if (muted) 0f else volume.toFloat()
        try { mp?.setVolume(v, v) } catch (_: Exception) {}
    }

    private fun applySpeed() {
        val p = mp ?: return
        if (!prepared) return
        try {
            val playing = p.isPlaying
            p.playbackParams = p.playbackParams.setSpeed(speed)
            // setting the speed starts a paused player: keep it paused
            if (!playing && p.isPlaying) p.pause()
        } catch (_: Exception) {}
    }

    private fun report(ended: Boolean = false, buffering: Boolean = false) {
        val p = mp
        val ok = p != null && prepared
        val state = JSONObject()
            .put("currentTime", if (ok) p!!.currentPosition / 1000.0 else 0.0)
            .put("duration", if (ok) maxOf(0, p!!.duration) / 1000.0 else 0.0)
            .put("isPlaying", ok && p!!.isPlaying)
            .put("isBuffering", buffering)
            .put("ended", ended)
        onState?.invoke(state)
    }
}

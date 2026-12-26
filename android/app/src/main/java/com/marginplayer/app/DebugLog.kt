package com.marginplayer.app

import android.util.Log
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * What happened in the app, kept in memory (the last 600 lines). Shake the phone
 * in the app to see it and copy it: the way to find out, without a computer, why
 * the music stopped.
 */
object DebugLog {
    private const val MAX = 600
    private val lines = ArrayDeque<String>()
    private val clock = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)

    @Synchronized
    fun add(message: String) {
        lines.addLast("${clock.format(Date())}  $message")
        while (lines.size > MAX) lines.removeFirst()
        Log.d("Margin", message)
    }

    @Synchronized
    fun text(): String = lines.joinToString("\n")
}

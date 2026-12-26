package com.marginplayer.proto

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** One screen: start / stop the test song and see what happened while the screen was off. */
class MainActivity : Activity() {

    private val handler = Handler(Looper.getMainLooper())
    private lateinit var statusView: TextView
    private lateinit var resultView: TextView

    private val tick = object : Runnable {
        override fun run() {
            statusView.text = PlayerService.status
            resultView.text = PlayerService.screenOffResult.ifEmpty {
                if (PlayerService.running) "Now lock your phone for a minute, then unlock it." else ""
            }
            handler.postDelayed(this, 1000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }

        val pad = (24 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(pad, pad * 3, pad, pad)
            setBackgroundColor(Color.parseColor("#141216"))
        }
        fun text(size: Float, color: String, bold: Boolean = false) = TextView(this).apply {
            textSize = size
            setTextColor(Color.parseColor(color))
            gravity = Gravity.CENTER
            if (bold) typeface = Typeface.DEFAULT_BOLD
            setPadding(0, pad / 3, 0, pad / 3)
        }

        root.addView(text(28f, "#F6F2F4", bold = true).apply { text = "Margin" })
        root.addView(text(14f, "#A59FA9").apply {
            text = "Prototype: does the music keep playing with the screen off?"
        })
        root.addView(text(16f, "#F6F2F4").apply {
            text = "${PlayerService.TITLE} · ${PlayerService.ARTIST}"
            setPadding(0, pad, 0, 0)
        })
        statusView = text(15f, "#FF4D7D")
        root.addView(statusView)
        resultView = text(15f, "#F6F2F4", bold = true)
        root.addView(resultView)

        root.addView(Button(this).apply {
            text = "Play"
            setOnClickListener {
                val i = Intent(this@MainActivity, PlayerService::class.java).setAction(PlayerService.ACTION_PLAY)
                startForegroundService(i)
            }
        })
        root.addView(Button(this).apply {
            text = "Stop"
            setOnClickListener {
                startService(Intent(this@MainActivity, PlayerService::class.java).setAction(PlayerService.ACTION_STOP))
            }
        })
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        handler.post(tick)
    }

    override fun onPause() {
        handler.removeCallbacks(tick)
        super.onPause()
    }
}

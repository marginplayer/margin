package com.marginplayer.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Margin's own updates on Android. The interface finds a newer version in the
 * latest GitHub release (src/ios/updates.ts) and asks for its APK here: it is
 * downloaded to the cache, then handed to Android's installer. Android only
 * accepts it if it is signed with the same key as the installed app.
 */
class Updater(private val activity: Activity, private val emit: (String, Any?) -> Unit) {
    private val pool = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val file get() = File(File(activity.cacheDir, "updates").apply { mkdirs() }, "Margin.apk")
    private var downloading = false

    /** Downloads `url`; sends `updateProgress` (0..100), then `updateReady` or `updateError`. */
    fun download(url: String) {
        if (downloading) return
        if (!url.startsWith("https://github.com/") && !url.startsWith("https://objects.githubusercontent.com/")) {
            emit("updateError", "Not a GitHub download")
            return
        }
        downloading = true
        pool.execute {
            var conn: HttpURLConnection? = null
            try {
                val part = File(file.parentFile, "Margin.apk.part")
                conn = URL(url).openConnection() as HttpURLConnection
                conn.connectTimeout = 20_000
                conn.readTimeout = 30_000
                conn.instanceFollowRedirects = true
                val total = conn.contentLengthLong
                var done = 0L
                var lastPercent = -1
                conn.inputStream.use { input ->
                    part.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            done += n
                            if (total > 0) {
                                val percent = (done * 100 / total).toInt()
                                if (percent != lastPercent) {
                                    lastPercent = percent
                                    main.post { emit("updateProgress", percent) }
                                }
                            }
                        }
                    }
                }
                if (total > 0 && done != total) throw IllegalStateException("download cut short")
                part.renameTo(file)
                DebugLog.add("update: downloaded ${done / 1024} KB")
                main.post { emit("updateReady", null) }
            } catch (e: Exception) {
                DebugLog.add("update: download failed: ${e.message}")
                main.post { emit("updateError", e.message ?: "Download failed") }
            } finally {
                conn?.disconnect()
                downloading = false
            }
        }
    }

    /**
     * Opens Android's installer on the downloaded APK. The first time, Android
     * asks to allow Margin to install apps: we open that setting instead, and
     * the user taps Install again after allowing it.
     */
    fun install(): String? {
        if (!file.exists()) return "No update downloaded"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            DebugLog.add("update: asking to allow installs from Margin")
            activity.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
            )
            return "allow_installs"
        }
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", file)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.startActivity(intent)
        return null
    }
}

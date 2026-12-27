package com.marginplayer.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import kotlin.math.sqrt

/**
 * The whole screen is Margin's interface (the same React app as on the desktop
 * and the iPhone), in a web view. It talks to the phone through
 * `window.marginAPI`, which src/ios/bridge.ts implements by calling
 * `MarginAndroid.postMessage`; answers come back through `__marginNative.reply`.
 */
class MainActivity : Activity(), SensorEventListener {
    private lateinit var root: FrameLayout
    private lateinit var ui: WebView
    private lateinit var playback: Playback
    private lateinit var assets: WebViewAssetLoader
    private val main = Handler(Looper.getMainLooper())

    private var sensors: SensorManager? = null
    private var lastShake = 0L
    private var logShowing = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(true)

        // the app draws behind the status and navigation bars; the padding below keeps it clear of them
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        root = FrameLayout(this)
        root.setBackgroundColor(BACKGROUND)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            // covers of Your Files (LocalFiles)
            .addPathHandler("/local-covers/", WebViewAssetLoader.InternalStoragePathHandler(this, localFiles.coverDir.apply { mkdirs() }))
            .build()
        ui = buildInterface()
        root.addView(ui, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // the hidden YouTube Music player goes on top (4 × 4 pixels, nearly transparent)
        playback = Playback(this, root)
        playback.emit = { name, payload -> emit(name, payload) }
        playback.files = localFiles
        // files added or removed while Margin was closed
        ui.postDelayed({ localFiles.rescan() }, 6000)

        ui.loadUrl(START_URL)
        sensors = getSystemService(Context.SENSOR_SERVICE) as SensorManager?

        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            // for the notification with the controls (the music plays without it too)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildInterface(): WebView {
        val view = WebView(this)
        view.setBackgroundColor(BACKGROUND)
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            // window.open(…) then goes through shouldOverrideUrlLoading, which opens the browser
            setSupportMultipleWindows(false)
        }
        view.addJavascriptInterface(UiBridge(), "MarginAndroid")
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, request: WebResourceRequest): WebResourceResponse? =
                assets.shouldInterceptRequest(request.url)

            /** Links in the interface (e.g. "Get Margin") open in the browser, not in the app. */
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == APP_HOST) return false
                openExternal(request.url.toString())
                return true
            }

            /** Android stopped the interface's page (memory): start it again. */
            override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                DebugLog.add("app: interface process ended (crash: ${detail.didCrash()}), rebuilding")
                root.removeView(v)
                v.destroy()
                ui = buildInterface()
                root.addView(ui, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                ui.loadUrl(START_URL)
                return true
            }
        }
        return view
    }

    // ---- app in front / in the background -------------------------------------

    override fun onStart() {
        super.onStart()
        playback.enterForeground()
    }

    override fun onStop() {
        super.onStop()
        // (the web views are not paused: the music must go on)
        playback.enterBackground()
    }

    override fun onResume() {
        super.onResume()
        sensors?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let {
            sensors?.registerListener(this, it, SensorManager.SENSOR_DELAY_UI)
        }
    }

    override fun onPause() {
        super.onPause()
        sensors?.unregisterListener(this)
    }

    /**
     * "Back" goes back in the interface (closes the queue, previous screen). On
     * the first screen it leaves the app without closing it, so the music keeps playing.
     */
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        ui.evaluateJavascript("(window.__marginBack ? window.__marginBack() : false)") { result ->
            if (result != "true") moveTaskToBack(true)
        }
    }

    override fun onDestroy() {
        playback.release()
        ui.destroy()
        super.onDestroy()
    }

    // ---- calls from the interface -------------------------------------------

    /** `MarginAndroid.postMessage(json)` / `MarginAndroid.version()` in the page (background thread). */
    private inner class UiBridge {
        @JavascriptInterface
        fun postMessage(json: String) {
            main.post { onUiMessage(json) }
        }

        @JavascriptInterface
        fun version(): String = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "0.0.0"
        } catch (e: Exception) {
            "0.0.0"
        }
    }

    /** Margin's own updates (APK from the latest GitHub release) */
    private val updater by lazy { Updater(this) { name, payload -> emit(name, payload) } }

    /** Your Files: the user's own audio files */
    private val localFiles by lazy { LocalFiles(this) { emit("localLibrary", it) } }
    private var folderPicked: ((JSONObject) -> Unit)? = null

    /** Android's folder picker; the app keeps read access to the folder chosen. */
    private fun pickFolder(done: (JSONObject) -> Unit) {
        folderPicked?.invoke(localFiles.library())
        folderPicked = done
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        )
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, PICK_FOLDER)
        } catch (e: Exception) {
            DebugLog.add("local: no folder picker: ${e.message}")
            folderPicked = null
            done(localFiles.library())
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_FOLDER) return
        val done = folderPicked ?: return
        folderPicked = null
        localFiles.folderPicked(if (resultCode == RESULT_OK) data?.data else null, done)
    }

    /** Discord sign-in sheet while it's open */
    private var login: DiscordLogin? = null

    /** The account session (a token signed by Margin's API), private to the app */
    private val accountPrefs by lazy { getSharedPreferences("account", Context.MODE_PRIVATE) }

    private fun onUiMessage(json: String) {
        val message = try { JSONObject(json) } catch (e: Exception) { return }
        val id = message.optInt("id")
        val method = message.optString("method")
        val args = message.optJSONObject("args") ?: JSONObject()
        fun reply(value: Any? = null, error: String? = null) {
            ui.evaluateJavascript(
                "window.__marginNative && window.__marginNative.reply($id, ${Json.of(error)}, ${Json.of(value)})",
                null
            )
        }

        when (method) {
            "ready" -> playback.uiReady()
            "http" -> {
                NativeHttp.request(args) { value, error -> reply(value, error) }
                return
            }
            "player.load" -> {
                val videoId = args.optString("videoId")
                if (videoId.isEmpty()) {
                    reply(error = "Missing videoId")
                    return
                }
                playback.load(videoId)
            }
            "player.play" -> playback.play()
            "player.pause" -> playback.pause()
            "player.seek" -> playback.seek(args.optDouble("seconds", 0.0))
            "player.volume" -> playback.setVolume(args.optDouble("volume", 1.0))
            "player.muted" -> playback.setMuted(args.optBoolean("muted", false))
            "player.effects" -> playback.setEffects(args)
            "local.library" -> {
                reply(localFiles.library())
                return
            }
            "local.add" -> {
                pickFolder { reply(it) }
                return
            }
            "local.remove" -> {
                localFiles.remove(args.optString("folder")) { reply(it) }
                return
            }
            "local.rescan" -> {
                localFiles.rescan { reply(it) }
                return
            }
            "queue" -> playback.setQueue(args)
            "openURL" -> openExternal(args.optString("url"))
            "account.login" -> {
                login?.cancel()
                login = DiscordLogin(this, args.optString("url"), args.optString("callbackPrefix")) { url, error ->
                    login = null
                    reply(url, error)
                }.also { it.show() }
                return
            }
            "account.cancel" -> login?.cancel()
            "update.download" -> updater.download(args.optString("url"))
            "update.install" -> {
                reply(updater.install())
                return
            }
            "account.token.get" -> {
                reply(accountPrefs.getString("token", null))
                return
            }
            "account.token.set" -> {
                val token = if (args.isNull("token")) null else args.optString("token")
                accountPrefs.edit().apply { if (token == null) remove("token") else putString("token", token) }.apply()
            }
            else -> {
                reply(error = "Unknown method: $method")
                return
            }
        }
        reply()
    }

    /** Event for the interface (see `window.__marginNative.emit` in src/ios/bridge.ts). */
    private fun emit(name: String, payload: Any?) {
        ui.evaluateJavascript(
            "window.__marginNative && window.__marginNative.emit(${Json.of(name)}, ${Json.of(payload)})",
            null
        )
    }

    private fun openExternal(url: String) {
        if (url.isEmpty()) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            DebugLog.add("app: can't open $url: ${e.message}")
        }
    }

    // ---- diagnostics: shake the phone to see the log ------------------------------

    override fun onSensorChanged(event: SensorEvent) {
        val x = event.values[0]
        val y = event.values[1]
        val z = event.values[2]
        val g = sqrt(x * x + y * y + z * z) / SensorManager.GRAVITY_EARTH
        if (g < 2.6f) return
        val now = SystemClock.elapsedRealtime()
        if (now - lastShake < 1500) return
        lastShake = now
        showLog()
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun showLog() {
        if (logShowing) return
        logShowing = true
        val text = DebugLog.text().ifEmpty { "(empty)" }
        val textView = TextView(this).apply {
            setText(text)
            typeface = Typeface.MONOSPACE
            textSize = 11f
            setTextIsSelectable(true)
            setPadding(40, 24, 40, 24)
        }
        val scroll = ScrollView(this).apply { addView(textView) }
        AlertDialog.Builder(this)
            .setTitle("Margin log")
            .setView(scroll)
            .setPositiveButton("Copy") { _, _ ->
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("Margin log", text))
                Toast.makeText(this, "Copied", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Close", null)
            .setOnDismissListener { logShowing = false }
            .show()
        scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
    }

    companion object {
        private const val APP_HOST = "appassets.androidplatform.net"
        private const val PICK_FOLDER = 41
        private const val START_URL = "https://$APP_HOST/assets/web/index.html"
        private val BACKGROUND = Color.rgb(18, 16, 20)
    }
}

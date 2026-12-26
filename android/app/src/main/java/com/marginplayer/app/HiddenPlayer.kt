package com.marginplayer.app

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.graphics.Bitmap
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.net.URLEncoder

/**
 * The official YouTube Music web player, in a web view nobody sees (like the
 * desktop app's hidden window and the iPhone app). `player.js` (built from
 * src/ios/playerPage.ts) runs in the page: it switches tracks, skips ads and
 * reports the state through `MarginPlayer.postMessage`.
 */
@SuppressLint("SetJavaScriptEnabled")
class HiddenPlayer(private val context: Context, private val container: ViewGroup) {
    /** videoId, currentTime, duration, isPlaying, isBuffering, ended */
    var onState: ((JSONObject) -> Unit)? = null
    /** "play", "pause", "next" or "prev", from the page's media session */
    var onMediaKey: ((String) -> Unit)? = null

    var target: String? = null
        private set

    lateinit var webView: WebView
        private set

    private val main = Handler(Looper.getMainLooper())
    private var userPaused = false
    private var volume = 1.0
    private var muted = false
    private var fx = JSONObject("""{"bass":0,"speed":1,"keepPitch":false,"reverb":0,"eightD":false}""")
    /** player.js is loaded in the current page and answered "ready" */
    private var pageReady = false
    private var loading = false
    private var hasPage = false
    private var documentStartScripts = false

    private val playerJs: String? = try {
        context.assets.open("player.js").bufferedReader().use { it.readText() }
    } catch (e: Exception) {
        DebugLog.add("player: player.js is missing from the app")
        null
    }

    init {
        build()
    }

    private fun build() {
        val view = WebView(context)
        webView = view
        pageReady = false
        loading = false
        hasPage = false

        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            // a phone's Chrome, not a "web view": YouTube treats those differently
            userAgentString = WebSettings.getDefaultUserAgent(context)
                .replace("; wv", "")
                .replace(Regex("Version/\\S+ "), "")
        }
        // keep the page's process running at full priority even when nobody sees it
        view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        view.addJavascriptInterface(PageBridge(), "MarginPlayer")

        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(view, true)
        // skips YouTube's EU cookie consent page, like the desktop app
        cookies.setCookie(
            "https://music.youtube.com",
            "SOCS=CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJmciACGgYIgLC_pwY; " +
                "Domain=.youtube.com; Path=/; Secure; Max-Age=31536000"
        )
        cookies.flush()

        documentStartScripts = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (documentStartScripts) {
            WebViewCompat.addDocumentStartJavaScript(
                view, ALWAYS_VISIBLE_SCRIPT, setOf("https://music.youtube.com", "https://consent.youtube.com")
            )
        } else {
            DebugLog.add("player: this Android's web view can't run scripts at page start")
        }

        view.webViewClient = object : WebViewClient() {
            override fun onPageStarted(v: WebView, url: String?, favicon: Bitmap?) {
                pageReady = false
                loading = true
                if (!documentStartScripts) v.evaluateJavascript(ALWAYS_VISIBLE_SCRIPT, null)
            }

            override fun onPageFinished(v: WebView, url: String?) {
                loading = false
                // (player.js does nothing if it's already in the page)
                playerJs?.let { v.evaluateJavascript(it, null) }
            }

            override fun onReceivedError(v: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                loading = false
                DebugLog.add("player: load failed: ${error.description}")
                retryLater()
            }

            /** The page's process was stopped (memory): start a new web view and load the song again. */
            override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                DebugLog.add("player: web process ended (crash: ${detail.didCrash()}), rebuilding")
                container.removeView(v)
                v.destroy()
                build()
                attach()
                target?.let { navigate(it) }
                return true
            }
        }
    }

    /** The player must be on screen to play, but nobody needs to see it: 4 × 4 pixels, nearly transparent. */
    fun attach() {
        val view = webView
        view.alpha = 0.01f
        view.isFocusable = false
        view.isClickable = false
        view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        container.addView(view, FrameLayout.LayoutParams(4, 4))
    }

    fun destroy() {
        container.removeView(webView)
        webView.destroy()
    }

    // ---- controls ----------------------------------------------------------

    /** Loads YouTube Music in the background so the first song starts fast. */
    fun warmUp() {
        if (hasPage) return
        hasPage = true
        webView.loadUrl("https://music.youtube.com/")
    }

    fun load(videoId: String) {
        target = videoId
        userPaused = false
        if (pageReady) {
            run("window.__marginPlayer.load(${Json.of(videoId)})")
        } else if (!hasPage || !loading) {
            navigate(videoId)
        }
        // otherwise the page is loading: it gets the song when it says "ready"
    }

    fun play() {
        userPaused = false
        val t = target
        if (pageReady) {
            run("window.__marginPlayer.play()")
        } else if (t != null && !loading) {
            navigate(t)
        }
    }

    fun pause() {
        userPaused = true
        if (pageReady) run("window.__marginPlayer.pause()")
    }

    fun seek(seconds: Double) {
        if (pageReady) run("window.__marginPlayer.seek(${Json.of(seconds)})")
    }

    fun setVolume(value: Double) {
        volume = value.coerceIn(0.0, 1.0)
        if (pageReady) run("window.__marginPlayer.setVolume(${Json.of(volume)})")
    }

    fun setMuted(value: Boolean) {
        muted = value
        if (pageReady) run("window.__marginPlayer.setMuted($value)")
    }

    fun setEffects(value: JSONObject) {
        fx = value
        if (pageReady) run("window.__marginPlayer.setEffects(${Json.of(value)})")
    }

    // ---- page --------------------------------------------------------------

    private fun navigate(videoId: String) {
        hasPage = true
        webView.loadUrl("https://music.youtube.com/watch?v=" + URLEncoder.encode(videoId, "UTF-8"))
    }

    private fun run(script: String) {
        webView.evaluateJavascript("(() => { if (window.__marginPlayer) { $script; } })()", null)
    }

    private fun retryLater() {
        main.postDelayed({
            val t = target
            if (!pageReady && !loading && t != null) navigate(t)
        }, 3000)
    }

    private fun handle(json: String) {
        val body = try { JSONObject(json) } catch (e: Exception) { return }
        when (body.optString("type")) {
            "ready" -> {
                pageReady = true
                DebugLog.add("player: page ready (${webView.url ?: "?"})")
                val config = JSONObject()
                    .put("target", target ?: JSONObject.NULL)
                    .put("userPaused", userPaused)
                    .put("volume", volume)
                    .put("muted", muted)
                    .put("fx", fx)
                run("window.__marginPlayer.configure(${Json.of(config)})")
            }
            "state" -> {
                // a report for an older song that was replaced in the meantime
                if (body.optString("videoId") != target) return
                onState?.invoke(body)
            }
            "mediaKey" -> body.optString("key").takeIf { it.isNotEmpty() }?.let { onMediaKey?.invoke(it) }
            "log" -> DebugLog.add("page: ${body.optString("message")}")
        }
    }

    /** `MarginPlayer.postMessage(json)` in the page (called on a background thread). */
    private inner class PageBridge {
        @JavascriptInterface
        fun postMessage(json: String) {
            main.post { handle(json) }
        }
    }

    companion object {
        /**
         * YouTube stops the song as soon as its page is hidden (screen off, app in
         * the background). Before YouTube's own code runs, the page is made to
         * always look visible, as the desktop app's hidden window does. Same
         * script as in ios/Margin/HiddenPlayer.swift.
         */
        const val ALWAYS_VISIBLE_SCRIPT = """
(() => {
  const props = { hidden: false, webkitHidden: false, visibilityState: 'visible', webkitVisibilityState: 'visible' };
  for (const [name, value] of Object.entries(props)) {
    try { Object.defineProperty(Document.prototype, name, { get: () => value, configurable: true }); } catch (e) {}
  }
  const stop = (e) => e.stopImmediatePropagation();
  for (const type of ['visibilitychange', 'webkitvisibilitychange']) {
    window.addEventListener(type, stop, true);
    document.addEventListener(type, stop, true);
  }
})();
"""
    }
}

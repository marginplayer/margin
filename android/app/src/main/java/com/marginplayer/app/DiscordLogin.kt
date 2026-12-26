package com.marginplayer.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * "Sign in with Discord": shows Margin's sign-in page (then Discord's) in a
 * full-screen sheet. At the end the Margin API redirects to
 * http://127.0.0.1:<port>/callback#token=…&nonce=… (the desktop app runs a
 * small server there). Here that redirect is caught before it loads, and its
 * URL goes back to the interface (src/ios/account.ts), which checks the nonce.
 */
class DiscordLogin(
    private val activity: Activity,
    private val url: String,
    private val callbackPrefix: String,
    private val done: (url: String?, error: String?) -> Unit,
) {
    private var finished = false
    private lateinit var dialog: Dialog
    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    fun show() {
        val density = activity.resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()

        web = WebView(activity)
        web.setBackgroundColor(Color.parseColor("#121014"))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // look like the phone's browser, not an embedded web view
            userAgentString = userAgentString.replace("; wv", "")
        }
        CookieManager.getInstance().setAcceptCookie(true)
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                catchCallback(request.url.toString())

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (catchCallback(url)) view.stopLoading()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && !catchCallback(request.url.toString())) {
                    DebugLog.add("login: page error ${error.errorCode} ${error.description}")
                }
            }
        }

        val close = TextView(activity).apply {
            text = "Cancel"
            setTextColor(Color.parseColor("#F06292"))
            textSize = 16f
            setPadding(dp(18), dp(14), dp(18), dp(14))
            setOnClickListener { finish(null, "cancelled") }
        }
        val title = TextView(activity).apply {
            text = "Sign in with Discord"
            setTextColor(Color.WHITE)
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER_VERTICAL
        }
        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#1B181D"))
            addView(close)
            addView(title)
        }
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#121014"))
            addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        }

        dialog = Dialog(activity, android.R.style.Theme_Material_NoActionBar).apply {
            setContentView(FrameLayout(activity).apply { addView(root) })
            setOnKeyListener { _, keyCode, event ->
                if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
                    if (web.canGoBack()) web.goBack() else finish(null, "cancelled")
                    true
                } else {
                    keyCode == KeyEvent.KEYCODE_BACK
                }
            }
            setOnDismissListener { finish(null, "cancelled") }
        }
        // keep the status bar area readable
        dialog.window?.statusBarColor = Color.parseColor("#1B181D")
        dialog.show()
        DebugLog.add("login: opening the sign-in page")
        web.loadUrl(url)
    }

    fun cancel() = finish(null, "cancelled")

    private fun catchCallback(url: String): Boolean {
        if (!url.startsWith(callbackPrefix)) return false
        DebugLog.add("login: got the answer")
        finish(url, null)
        return true
    }

    private fun finish(url: String?, error: String?) {
        if (finished) return
        finished = true
        try {
            if (dialog.isShowing) dialog.dismiss()
        } catch (_: Exception) {
        }
        web.post { web.destroy() }
        done(url, error)
    }
}

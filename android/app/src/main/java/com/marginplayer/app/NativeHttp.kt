package com.marginplayer.app

import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Network requests for the interface (search, radio, lyrics). Done here rather
 * than with the page's fetch: no CORS, and any header can be set. No cookies.
 */
object NativeHttp {
    private val pool = Executors.newFixedThreadPool(4)
    private val main = Handler(Looper.getMainLooper())

    /** `args`: url, method, headers, body. Answers `{ status, body }` (body as text). */
    fun request(args: JSONObject, done: (Any?, String?) -> Unit) {
        val urlText = args.optString("url")
        val method = args.optString("method", "GET")
        val headers = args.optJSONObject("headers")
        val body = if (args.has("body") && !args.isNull("body")) args.getString("body") else null

        pool.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = URL(urlText).openConnection() as HttpURLConnection
                conn.connectTimeout = 20_000
                conn.readTimeout = 20_000
                conn.requestMethod = method
                conn.instanceFollowRedirects = true
                headers?.keys()?.forEach { name ->
                    // Android unzips answers by itself only if it chose the encoding
                    if (!name.equals("accept-encoding", ignoreCase = true)) {
                        conn.setRequestProperty(name, headers.optString(name))
                    }
                }
                if (body != null) {
                    conn.doOutput = true
                    conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
                val status = conn.responseCode
                val stream = if (status >= 400) conn.errorStream else conn.inputStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                val result = JSONObject().put("status", status).put("body", text)
                main.post { done(result, null) }
            } catch (e: Exception) {
                val message = e.message ?: e.javaClass.simpleName
                main.post { done(null, message) }
            } finally {
                conn?.disconnect()
            }
        }
    }
}

import UIKit
import WebKit

/// The official YouTube Music web player, in a web view nobody sees (like the
/// desktop app's hidden window). `player.js` (built from src/ios/playerPage.ts)
/// runs in the page: it switches tracks, skips ads and reports the state.
final class HiddenPlayer: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let webView: WKWebView

    /// videoId, currentTime, duration, isPlaying, isBuffering, ended
    var onState: (([String: Any]) -> Void)?
    /// "playpause", "next" or "prev", from the page's media session
    var onMediaKey: ((String) -> Void)?

    private(set) var target: String?
    private var userPaused = false
    private var volume = 1.0
    private var muted = false
    private var fx: [String: Any] = ["bass": 0, "speed": 1, "keepPitch": false, "reverb": 0, "eightD": false]
    /// player.js is loaded in the current page and answered "ready"
    private var pageReady = false
    private var cookieSet = false

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let controller = WKUserContentController()
        config.userContentController = controller
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 4, height: 4), configuration: config)
        super.init()

        controller.add(self, name: "player")
        controller.addUserScript(
            WKUserScript(source: Self.alwaysVisibleScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        if let url = Bundle.main.url(forResource: "player", withExtension: "js"),
           let source = try? String(contentsOf: url, encoding: .utf8) {
            controller.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            )
        } else {
            DebugLog.add("player: player.js is missing from the app")
        }
        webView.navigationDelegate = self
        if #available(iOS 16.4, *) { webView.isInspectable = true }
    }

    /// YouTube stops the song as soon as its page is hidden (phone locked, app in
    /// the background). Before YouTube's own code runs, the page is made to
    /// always look visible, as the desktop app's hidden window does.
    private static let alwaysVisibleScript = """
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

    // MARK: - Controls

    /// Loads YouTube Music in the background so the first song starts fast.
    func warmUp() {
        withConsentCookie { [weak self] in
            guard let self = self, self.webView.url == nil else { return }
            self.webView.load(URLRequest(url: URL(string: "https://music.youtube.com/")!))
        }
    }

    func load(_ videoId: String) {
        target = videoId
        userPaused = false
        if pageReady {
            run("window.__marginPlayer.load(\(jsJSON(videoId)))")
        } else if webView.url == nil || !webView.isLoading {
            navigate(videoId)
        }
        // otherwise the page is loading: it gets the song when it says "ready"
    }

    func play() {
        userPaused = false
        if pageReady {
            run("window.__marginPlayer.play()")
        } else if let target = target, !webView.isLoading {
            navigate(target)
        }
    }

    func pause() {
        userPaused = true
        if pageReady { run("window.__marginPlayer.pause()") }
    }

    func seek(_ seconds: Double) {
        if pageReady { run("window.__marginPlayer.seek(\(seconds))") }
    }

    func setVolume(_ value: Double) {
        volume = max(0, min(1, value))
        if pageReady { run("window.__marginPlayer.setVolume(\(volume))") }
    }

    func setMuted(_ value: Bool) {
        muted = value
        if pageReady { run("window.__marginPlayer.setMuted(\(value))") }
    }

    func setEffects(_ value: [String: Any]) {
        fx = value
        if pageReady { run("window.__marginPlayer.setEffects(\(jsJSON(value)))") }
    }

    // MARK: - Page

    private func navigate(_ videoId: String) {
        withConsentCookie { [weak self] in
            var parts = URLComponents(string: "https://music.youtube.com/watch")!
            parts.queryItems = [URLQueryItem(name: "v", value: videoId)]
            self?.webView.load(URLRequest(url: parts.url!))
        }
    }

    private func run(_ script: String) {
        webView.evaluateJavaScript("(() => { if (window.__marginPlayer) { \(script); } })()") { _, error in
            if let error = error { DebugLog.add("player script error: \(error.localizedDescription)") }
        }
    }

    /// Skips YouTube's EU cookie consent page, like the desktop app.
    private func withConsentCookie(_ then: @escaping () -> Void) {
        if cookieSet {
            then()
            return
        }
        let cookie = HTTPCookie(properties: [
            .domain: ".youtube.com",
            .path: "/",
            .name: "SOCS",
            .value: "CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJmciACGgYIgLC_pwY",
            .secure: "TRUE",
            .expires: Date().addingTimeInterval(365 * 24 * 3600),
        ])
        guard let cookie = cookie else {
            then()
            return
        }
        webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in
            self?.cookieSet = true
            then()
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            pageReady = true
            DebugLog.add("player: page ready (\(webView.url?.absoluteString ?? "?"))")
            let config: [String: Any] = [
                "target": target ?? NSNull(),
                "userPaused": userPaused,
                "volume": volume,
                "muted": muted,
                "fx": fx,
            ]
            run("window.__marginPlayer.configure(\(jsJSON(config)))")
        case "state":
            // a report for an older song that was replaced in the meantime
            guard let id = body["videoId"] as? String, id == target else { return }
            onState?(body)
        case "mediaKey":
            if let key = body["key"] as? String { onMediaKey?(key) }
        case "log":
            DebugLog.add("page: \(body["message"] ?? "")")
        default:
            break
        }
    }

    // MARK: - Navigation

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        pageReady = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DebugLog.add("player: load failed: \(error.localizedDescription)")
        retryLater()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        DebugLog.add("player: page failed: \(error.localizedDescription)")
        retryLater()
    }

    /// The page's process was stopped by iOS (memory): load the song again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        DebugLog.add("player: web process ended, reloading")
        pageReady = false
        if let target = target { navigate(target) } else { webView.reload() }
    }

    private func retryLater() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self = self, !self.pageReady, !self.webView.isLoading else { return }
            if let target = self.target { self.navigate(target) }
        }
    }
}

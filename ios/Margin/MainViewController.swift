import UIKit
import WebKit

/// The whole screen is Margin's interface (the same React app as on the
/// desktop), in a web view. It talks to the phone through `window.marginAPI`,
/// which src/ios/bridge.ts implements by calling `webkit.messageHandlers.margin`.
final class MainViewController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    private let playback = Playback()
    /// Your Files: the user's own audio files
    private let localFiles = LocalFiles()
    private var webView: WKWebView!

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let background = UIColor(red: 0.07, green: 0.06, blue: 0.08, alpha: 1)
        view.backgroundColor = background

        let config = WKWebViewConfiguration()
        if let root = Bundle.main.url(forResource: "web", withExtension: nil) {
            config.setURLSchemeHandler(
                AppSchemeHandler(root: root, covers: localFiles.coverDir), forURLScheme: AppSchemeHandler.scheme
            )
        } else {
            DebugLog.add("app: the interface (web/) is missing from the app")
        }
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
        let controller = WKUserContentController()
        controller.addUserScript(WKUserScript(
            source: "window.__MARGIN_IOS__ = { version: \(jsJSON(version)) };",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "margin")
        config.userContentController = controller
        config.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = background
        webView.scrollView.backgroundColor = background
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // full screen: the page leaves room for the clock and the home bar itself
            // (viewport-fit=cover and env(safe-area-inset-*) in src/ios/phone.css)
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        // the player must be in the view hierarchy to play, but nobody needs to see it.
        // It sits on top (4 × 4 points, nearly transparent), like in the prototype.
        let playerView = playback.player.webView
        playerView.alpha = 0.01
        playerView.isUserInteractionEnabled = false
        view.addSubview(playerView)

        playback.emit = { [weak self] name, payload in self?.emit(name, payload) }
        playback.files = localFiles
        localFiles.onChange = { [weak self] lib in self?.emit("localLibrary", lib) }
        // files added in the Files app while Margin was closed
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.localFiles.rescan() }
        webView.load(URLRequest(url: AppSchemeHandler.startURL))
    }

    // MARK: - Diagnostics: shake the phone to see the log

    override var canBecomeFirstResponder: Bool { true }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
    }

    override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        guard motion == .motionShake, presentedViewController == nil else { return }
        let log = DebugLogViewController()
        log.modalPresentationStyle = .fullScreen
        present(log, animated: true)
    }

    /// Event for the interface (see `window.__marginNative.emit` in src/ios/bridge.ts).
    private func emit(_ name: String, _ payload: Any) {
        let script = "window.__marginNative && window.__marginNative.emit(\(jsJSON(name)), \(jsJSON(payload)))"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    // MARK: - Calls from the interface

    /// Discord sign-in sheet while it's open
    private var login: DiscordLogin?

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let method = body["method"] as? String else {
            replyHandler(nil, "Bad message")
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        let number = { (key: String) in (args[key] as? NSNumber)?.doubleValue ?? 0 }

        switch method {
        case "ready":
            playback.uiReady()
        case "http":
            NativeHTTP.request(args, done: replyHandler)
            return
        case "player.load":
            guard let id = args["videoId"] as? String else {
                replyHandler(nil, "Missing videoId")
                return
            }
            playback.load(id)
        case "player.play":
            playback.play()
        case "player.pause":
            playback.pause()
        case "player.seek":
            playback.seek(number("seconds"))
        case "player.volume":
            playback.setVolume(number("volume"))
        case "player.muted":
            playback.setMuted(args["muted"] as? Bool ?? false)
        case "player.effects":
            playback.setEffects(args)
        case "local.library":
            replyHandler(localFiles.library(), nil)
            return
        case "local.add":
            localFiles.add(from: self) { lib in replyHandler(lib, nil) }
            return
        case "local.remove":
            localFiles.remove(args["folder"] as? String ?? "", from: self) { lib in replyHandler(lib, nil) }
            return
        case "local.rescan":
            localFiles.rescan { lib in replyHandler(lib, nil) }
            return
        case "queue":
            playback.setQueue(args)
        case "openURL":
            if let text = args["url"] as? String, let url = URL(string: text) {
                UIApplication.shared.open(url)
            }
        case "account.login":
            guard let text = args["url"] as? String, let url = URL(string: text),
                  let prefix = args["callbackPrefix"] as? String else {
                replyHandler(nil, "Bad sign-in request")
                return
            }
            login?.cancel()
            let sheet = DiscordLogin(url: url, callbackPrefix: prefix) { [weak self] answer, error in
                self?.login = nil
                replyHandler(answer, error)
            }
            login = sheet
            sheet.present(from: self)
            return
        case "account.cancel":
            login?.cancel()
        case "account.token.get":
            replyHandler(AccountToken.get(), nil)
            return
        case "account.token.set":
            AccountToken.set(args["token"] as? String)
        default:
            replyHandler(nil, "Unknown method: \(method)")
            return
        }
        replyHandler(nil, nil)
    }

    // MARK: - Navigation

    /// Links in the interface (e.g. "Get Margin") open in Safari, not in the app.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if mainFrame, let url = navigationAction.request.url,
           url.scheme != AppSchemeHandler.scheme, url.scheme != "about" {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /// window.open(…) from the interface: open the link in Safari.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url { UIApplication.shared.open(url) }
        return nil
    }

    /// iOS stopped the interface's page (memory): load it again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: AppSchemeHandler.startURL))
    }
}

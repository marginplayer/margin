import UIKit
import WebKit
import AVFoundation
import MediaPlayer

/// Prototype: plays one song from YouTube Music in a hidden WKWebView (like the
/// desktop app's hidden window), with an audio session that allows background
/// playback, lock screen controls, and records whether the music kept playing
/// while the app was in the background / the phone was locked. No tricks: if
/// YouTube pauses the music, the prototype just reports it.
final class Player: NSObject, WKScriptMessageHandler {
    static let videoId = "X1rnIBLtNPw"
    static let title = "Took Her To The O"
    static let artist = "King Von"

    let webView: WKWebView
    var onChange: (() -> Void)?

    private(set) var status = "Stopped"
    private(set) var screenOffResult = ""
    private(set) var running = false

    private var position = 0.0
    private var duration = 0.0
    private var paused = true
    private var visibility = "?"

    private var backgroundAt: Date?
    private var backgroundPosition = 0.0
    private var pausedInBackground = false

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let controller = WKUserContentController()
        config.userContentController = controller
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 4, height: 4), configuration: config)
        super.init()
        controller.add(self, name: "marginBridge")
        controller.addUserScript(
            WKUserScript(source: pageScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        )

        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(didEnterBackground),
                       name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(willEnterForeground),
                       name: UIApplication.willEnterForegroundNotification, object: nil)
        setupRemoteCommands()
    }

    // MARK: - Controls

    func start() {
        guard !running else { return }
        running = true
        screenOffResult = ""
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default)
            try session.setActive(true)
        } catch {
            status = "Audio session error: \(error.localizedDescription)"
        }
        status = "Loading YouTube Music…"
        onChange?()

        // skip the EU cookie consent page, like the desktop app
        let cookie = HTTPCookie(properties: [
            .domain: ".youtube.com",
            .path: "/",
            .name: "SOCS",
            .value: "CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJmciACGgYIgLC_pwY",
            .secure: "TRUE",
            .expires: Date().addingTimeInterval(365 * 24 * 3600),
        ])
        let load = { [weak self] in
            guard let url = URL(string: "https://music.youtube.com/watch?v=\(Player.videoId)") else { return }
            self?.webView.load(URLRequest(url: url))
        }
        if let cookie {
            webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { load() }
        } else {
            load()
        }
    }

    func stop() {
        running = false
        status = "Stopped"
        webView.load(URLRequest(url: URL(string: "about:blank")!))
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        onChange?()
    }

    func toggle() {
        video("if (v.paused) { v.play(); } else { v.pause(); }")
    }

    private func video(_ code: String) {
        webView.evaluateJavaScript(
            "(function(){var v=document.querySelector('video');if(v){\(code)}})()",
            completionHandler: nil
        )
    }

    private func setupRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in self?.video("v.play();"); return .success }
        c.pauseCommand.addTarget { [weak self] _ in self?.video("v.pause();"); return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in self?.toggle(); return .success }
    }

    // MARK: - Background test

    @objc private func didEnterBackground() {
        guard running else { return }
        backgroundAt = Date()
        backgroundPosition = position
        pausedInBackground = false
    }

    @objc private func willEnterForeground() {
        guard let since = backgroundAt else { return }
        backgroundAt = nil
        let offFor = Date().timeIntervalSince(since)
        // give the page a moment to report its real position
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self else { return }
            let played = self.position - self.backgroundPosition
            let ok = played > offFor * 0.8 || (self.duration > 0 && self.position >= self.duration - 2)
            if ok {
                self.screenOffResult = "Locked \(fmt(offFor)): the music kept playing (\(fmt(played)) played) ✔"
            } else {
                self.screenOffResult = "Locked \(fmt(offFor)): only \(fmt(max(0, played))) played, the music stopped ✘"
                    + (self.pausedInBackground ? " (YouTube paused it)" : "")
            }
            self.onChange?()
        }
    }

    // MARK: - Messages from the page

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let d = message.body as? [String: Any] else { return }
        let pos = (d["pos"] as? NSNumber)?.doubleValue ?? -1
        let dur = (d["dur"] as? NSNumber)?.doubleValue ?? 0
        let isPaused = (d["paused"] as? NSNumber)?.boolValue ?? true
        visibility = d["vis"] as? String ?? "?"

        if backgroundAt != nil && isPaused && !paused { pausedInBackground = true }
        position = max(0, pos)
        duration = dur
        paused = isPaused

        if pos < 0 {
            status = "Waiting for the player…"
        } else {
            status = "\(isPaused ? "Paused" : "Playing")  \(fmt(position)) / \(fmt(duration))  (page: \(visibility))"
        }

        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: Player.title,
            MPMediaItemPropertyArtist: Player.artist,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: isPaused ? 0.0 : 1.0,
        ]
        onChange?()
    }
}

private func fmt(_ seconds: Double) -> String {
    let s = max(0, Int(seconds))
    return String(format: "%d:%02d", s / 60, s % 60)
}

/// Runs in the YouTube Music page: starts the song once, then reports the
/// player's state every second. It never restarts the music on its own after
/// it started, so the test shows what YouTube really does in the background.
private let pageScript = """
(function () {
  if (window.__marginProto) return;
  window.__marginProto = true;
  var started = false, tries = 0;
  function send(o) { try { window.webkit.messageHandlers.marginBridge.postMessage(o); } catch (e) {} }
  setInterval(function () {
    var v = document.querySelector('video');
    if (!v) { send({ pos: -1, dur: 0, paused: true, vis: document.visibilityState }); return; }
    if (!started && tries < 30) {
      tries++;
      if (!v.paused && v.currentTime > 0) started = true;
      else { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
    }
    send({ pos: v.currentTime || 0, dur: isFinite(v.duration) ? v.duration : 0, paused: v.paused, vis: document.visibilityState });
  }, 1000);
})();
"""

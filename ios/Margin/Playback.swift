import UIKit
import AVFoundation
import MediaPlayer

/// A song as the interface describes it (see `Track` in src/types.ts).
struct QueueTrack {
    let videoId: String
    let title: String
    let artist: String
    let album: String?
    let duration: Double
    let artwork: String

    init?(_ value: Any?) {
        guard let d = value as? [String: Any], let id = d["videoId"] as? String else { return nil }
        videoId = id
        title = d["title"] as? String ?? ""
        artist = d["artist"] as? String ?? ""
        album = d["album"] as? String
        duration = (d["duration"] as? NSNumber)?.doubleValue ?? 0
        artwork = (d["thumbnailHd"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? d["thumbnail"] as? String ?? ""
    }
}

/// Glue between the interface, the hidden player and iOS: audio session, lock
/// screen (Now Playing + remote buttons), and the queue while the phone is locked.
///
/// While the app is in the foreground, the interface owns the queue: it gets
/// every player state and decides what plays next. Once the phone is locked the
/// interface's page may be asleep, so this class moves on to the next song
/// itself (from the list the interface sent with `setQueue`) and, back in the
/// foreground, tells the interface which song it is on (`nativeAdvance`).
final class Playback: NSObject {
    let player = HiddenPlayer()
    /// Your Files: the user's own audio files, played without the YouTube page
    let local = LocalPlayer()
    var files: LocalFiles?
    /// the current song is one of the user's files
    private var usingLocal = false
    /// Sends an event to the interface: name, JSON-friendly payload
    var emit: ((String, Any) -> Void)?

    private var current: QueueTrack?
    private var upNext: [QueueTrack] = []
    private var history: [QueueTrack] = []
    private var repeatOne = false

    private var inBackground = false
    /// Song this class moved on to while locked; the interface hasn't caught up yet
    private var advancedTo: String?
    /// Latest player state not sent to the interface (while in the background)
    private var pendingState: [String: Any]?

    private var position = 0.0
    private var duration = 0.0
    private var isPlaying = false
    private var lastInfoUpdate = Date.distantPast
    private var lastRemoteCommand = Date.distantPast
    private var resumeAfterInterruption = false
    private var backgroundAt = Date.distantPast
    private var backgroundReports = 0
    private var lastBackgroundLog = Date.distantPast

    private var artwork: MPMediaItemArtwork?
    private var artworkFor: String?
    private var artworkLoading: String?

    override init() {
        super.init()
        // only the player of the current song speaks
        player.onState = { [weak self] state in
            guard let self = self, !self.usingLocal else { return }
            self.playerState(state)
        }
        local.onState = { [weak self] state in
            guard let self = self, self.usingLocal else { return }
            self.playerState(state)
        }
        player.onMediaKey = { [weak self] key in self?.pageMediaKey(key) }

        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(didEnterBackground),
                       name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(willEnterForeground),
                       name: UIApplication.willEnterForegroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioInterruption(_:)),
                       name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioRouteChange(_:)),
                       name: AVAudioSession.routeChangeNotification, object: nil)

        // Once, before anything plays (like the prototype). Activating it again
        // later interrupts the audio of the YouTube page (WebKit has its own
        // session): the two would keep cutting each other off.
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            DebugLog.add("audio session error: \(error.localizedDescription)")
        }
        setupRemoteCommands()
        player.warmUp()
    }

    // MARK: - The two players: YouTube page, or one of the user's files

    private func engLoad(_ videoId: String) {
        if videoId.hasPrefix("local:") {
            if !usingLocal { player.pause() }
            usingLocal = true
            guard let url = files?.url(of: videoId) else {
                DebugLog.add("local: \(videoId) isn't in Your Files any more")
                local.stop()
                playerState(["isPlaying": false])
                return
            }
            local.load(url)
        } else {
            if usingLocal { local.stop() }
            usingLocal = false
            player.load(videoId)
        }
    }

    private func engPlay() { if usingLocal { local.play() } else { player.play() } }
    private func engPause() { if usingLocal { local.pause() } else { player.pause() } }
    private func engSeek(_ seconds: Double) { if usingLocal { local.seek(seconds) } else { player.seek(seconds) } }

    func setVolume(_ value: Double) {
        player.setVolume(value)
        local.setVolume(value)
    }

    func setMuted(_ value: Bool) {
        player.setMuted(value)
        local.setMuted(value)
    }

    func setEffects(_ value: [String: Any]) {
        player.setEffects(value)
        local.setEffects(value)
    }

    // MARK: - From the interface

    func uiReady() {
        if let state = pendingState {
            emit?("playerState", state)
            pendingState = nil
        }
    }

    func load(_ videoId: String) {
        if advancedTo == videoId {
            // the interface catching up with a song already playing
            advancedTo = nil
            return
        }
        advancedTo = nil
        position = 0
        duration = 0
        engLoad(videoId)
    }

    func play() {
        engPlay()
    }

    func pause() {
        engPause()
    }

    func seek(_ seconds: Double) {
        position = seconds
        engSeek(seconds)
        updateNowPlaying(force: true)
    }

    func setQueue(_ args: [String: Any]) {
        let newCurrent = QueueTrack(args["current"])
        if let old = current, old.videoId != newCurrent?.videoId {
            history.append(old)
            if history.count > 50 { history.removeFirst(history.count - 50) }
        }
        current = newCurrent
        upNext = (args["upNext"] as? [Any] ?? []).compactMap { QueueTrack($0) }
        repeatOne = args["repeatOne"] as? Bool ?? false
        updateNowPlaying(force: true)
    }

    // MARK: - From the hidden player

    private func playerState(_ s: [String: Any]) {
        let ended = s["ended"] as? Bool ?? false
        let state: [String: Any] = [
            "currentTime": (s["currentTime"] as? NSNumber)?.doubleValue ?? 0,
            "duration": (s["duration"] as? NSNumber)?.doubleValue ?? 0,
            "isPlaying": s["isPlaying"] as? Bool ?? false,
            "isBuffering": s["isBuffering"] as? Bool ?? false,
            "ended": ended,
        ]
        position = state["currentTime"] as! Double
        if let d = state["duration"] as? Double, d > 0 { duration = d }
        let playing = state["isPlaying"] as! Bool
        let playingChanged = playing != isPlaying
        isPlaying = playing
        updateNowPlaying(force: playingChanged)
        if playingChanged {
            DebugLog.add("player: \(playing ? "playing" : "paused") at \(Int(position))s\(inBackground ? " (background)" : "")")
        }

        if inBackground {
            backgroundReports += 1
            if Date().timeIntervalSince(lastBackgroundLog) > 10 {
                lastBackgroundLog = Date()
                DebugLog.add("background: page alive, \(backgroundReports) reports, at \(Int(position))s, \(playing ? "playing" : "not playing")")
            }
            if ended {
                DebugLog.add("background: song ended, moving on by itself")
                advance()
            } else {
                pendingState = state
            }
            return
        }
        emit?("playerState", state)
    }

    // MARK: - Queue while the phone is locked

    /// Next song without the interface (end of a song, or the lock screen's "next").
    private func advance() {
        if repeatOne {
            engSeek(0)
            engPlay()
            return
        }
        guard !upNext.isEmpty else { return }
        let next = upNext.removeFirst()
        if let c = current { history.append(c) }
        current = next
        startNative(next)
    }

    private func goBack() {
        if position > 3 || history.isEmpty {
            seek(0)
            return
        }
        let previous = history.removeLast()
        if let c = current { upNext.insert(c, at: 0) }
        current = previous
        startNative(previous)
    }

    private func startNative(_ track: QueueTrack) {
        advancedTo = track.videoId
        pendingState = nil
        position = 0
        duration = track.duration
        engLoad(track.videoId)
        updateNowPlaying(force: true)
    }

    @objc private func didEnterBackground() {
        inBackground = true
        backgroundAt = Date()
        backgroundReports = 0
        DebugLog.add("app: background (\(isPlaying ? "playing" : "not playing") at \(Int(position))s)")
    }

    @objc private func willEnterForeground() {
        inBackground = false
        DebugLog.add("app: foreground, \(backgroundReports) player reports while in background"
            + (advancedTo.map { ", moved on to \($0)" } ?? ""))
        if let id = advancedTo { emit?("nativeAdvance", id) }
        if let state = pendingState {
            emit?("playerState", state)
            pendingState = nil
        }
    }

    // MARK: - Lock screen, Control Center, headphones

    private func setupRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in
            self?.lastRemoteCommand = Date()
            DebugLog.add("remote: play")
            self?.play()
            return .success
        }
        c.pauseCommand.addTarget { [weak self] _ in
            self?.lastRemoteCommand = Date()
            DebugLog.add("remote: pause")
            self?.pause()
            return .success
        }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let self = self else { return .commandFailed }
            self.lastRemoteCommand = Date()
            DebugLog.add("remote: play/pause")
            if self.isPlaying { self.pause() } else { self.play() }
            return .success
        }
        c.nextTrackCommand.addTarget { [weak self] _ in
            self?.lastRemoteCommand = Date()
            self?.mediaKey("next")
            return .success
        }
        c.previousTrackCommand.addTarget { [weak self] _ in
            self?.lastRemoteCommand = Date()
            self?.mediaKey("prev")
            return .success
        }
        c.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let e = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.seek(e.positionTime)
            return .success
        }
    }

    /// Buttons that went to the YouTube page's media session instead of ours.
    private func pageMediaKey(_ key: String) {
        DebugLog.add("page media session: \(key)\(inBackground ? " (background)" : "")")
        // the same press can reach both: ours already handled it
        if Date().timeIntervalSince(lastRemoteCommand) < 0.6 { return }
        // locking the phone can send a "pause" to the page: that's not the user
        if inBackground && key == "pause" && Date().timeIntervalSince(backgroundAt) < 3 {
            DebugLog.add("ignored: pause right after locking")
            return
        }
        switch key {
        case "play": play()
        case "pause": pause()
        case "playpause": if isPlaying { pause() } else { play() }
        default: mediaKey(key)
        }
    }

    private func mediaKey(_ key: String) {
        if !inBackground {
            emit?("mediaKey", key)
        } else if key == "next" {
            advance()
        } else if key == "prev" {
            goBack()
        }
    }

    @objc private func audioInterruption(_ note: Notification) {
        guard let info = note.userInfo,
              let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw)
        else { return }
        switch type {
        case .began:
            // a call or an alarm: iOS pauses the sound itself. Margin doesn't pause
            // on its own here (iOS also sends this in other cases, like suspending)
            let suspended = (info[AVAudioSessionInterruptionWasSuspendedKey] as? Bool) ?? false
            DebugLog.add("audio interruption began\(suspended ? " (app was suspended)" : "")")
            if !suspended { resumeAfterInterruption = resumeAfterInterruption || isPlaying }
        case .ended:
            let options = (info[AVAudioSessionInterruptionOptionKey] as? UInt)
                .map { AVAudioSession.InterruptionOptions(rawValue: $0) } ?? []
            DebugLog.add("audio interruption ended\(options.contains(.shouldResume) ? ", should resume" : "")")
            if resumeAfterInterruption && options.contains(.shouldResume) { play() }
            resumeAfterInterruption = false
        @unknown default:
            break
        }
    }

    @objc private func audioRouteChange(_ note: Notification) {
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw)
        else { return }
        DebugLog.add("audio route change: \(reason.rawValue)")
        // headphones unplugged / AirPods taken out: pause, like every music app
        if reason == .oldDeviceUnavailable {
            DispatchQueue.main.async { [weak self] in self?.pause() }
        }
    }

    // MARK: - Now Playing

    private func updateNowPlaying(force: Bool) {
        guard force || Date().timeIntervalSince(lastInfoUpdate) > 1 else { return }
        lastInfoUpdate = Date()
        guard let track = current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: track.title,
            MPMediaItemPropertyArtist: track.artist,
            MPMediaItemPropertyPlaybackDuration: duration > 0 ? duration : track.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0,
        ]
        if let album = track.album { info[MPMediaItemPropertyAlbumTitle] = album }
        if artworkFor == track.videoId, let art = artwork {
            info[MPMediaItemPropertyArtwork] = art
        } else {
            loadArtwork(track)
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func loadArtwork(_ track: QueueTrack) {
        guard artworkLoading != track.videoId, let url = files?.coverFile(track.artwork) ?? URL(string: track.artwork) else { return }
        artworkLoading = track.videoId
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data = data, let image = UIImage(data: data) else { return }
            DispatchQueue.main.async {
                guard let self = self, self.current?.videoId == track.videoId else { return }
                self.artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                self.artworkFor = track.videoId
                self.updateNowPlaying(force: true)
            }
        }.resume()
    }
}

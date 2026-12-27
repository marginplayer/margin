import AVFoundation

/// Plays the user's own files (Your Files) with AVPlayer, and reports the same
/// states as the hidden YouTube player (HiddenPlayer), so Playback treats both
/// alike: lock screen, Control Center, the queue while the phone is locked.
final class LocalPlayer {
    var onState: (([String: Any]) -> Void)?

    private var player: AVPlayer?
    private var timeObserver: Any?
    private var observers: [NSKeyValueObservation] = []
    private var endObserver: NSObjectProtocol?
    private var wantsToPlay = false
    private var volume: Float = 1
    private var muted = false
    private var speed: Float = 1

    func load(_ url: URL) {
        stop()
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = .timeDomain
        let p = AVPlayer(playerItem: item)
        p.automaticallyWaitsToMinimizeStalling = false
        p.volume = muted ? 0 : volume
        player = p
        wantsToPlay = true

        timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] _ in
            self?.report()
        }
        observers.append(p.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.report() }
        })
        observers.append(item.observe(\.status, options: [.new]) { [weak self] item, _ in
            DispatchQueue.main.async {
                if item.status == .failed {
                    DebugLog.add("local: can't play this file: \(item.error?.localizedDescription ?? "?")")
                }
                self?.report()
            }
        })
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
        ) { [weak self] _ in
            self?.wantsToPlay = false
            self?.report(ended: true)
        }
        p.playImmediately(atRate: speed)
    }

    func play() {
        guard let p = player else { return }
        wantsToPlay = true
        p.playImmediately(atRate: speed)
    }

    func pause() {
        wantsToPlay = false
        player?.pause()
        report()
    }

    func seek(_ seconds: Double) {
        player?.seek(to: CMTime(seconds: seconds, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            DispatchQueue.main.async { self?.report() }
        }
    }

    /// Stops and lets go of the file (a YouTube song plays next).
    func stop() {
        if let t = timeObserver { player?.removeTimeObserver(t) }
        timeObserver = nil
        observers.forEach { $0.invalidate() }
        observers = []
        if let e = endObserver { NotificationCenter.default.removeObserver(e) }
        endObserver = nil
        player?.pause()
        player = nil
        wantsToPlay = false
    }

    func setVolume(_ value: Double) {
        volume = Float(max(0, min(1, value)))
        player?.volume = muted ? 0 : volume
    }

    func setMuted(_ value: Bool) {
        muted = value
        player?.volume = muted ? 0 : volume
    }

    /// Only the speed applies to files on the phone (bass, reverb and 8D need the YouTube page).
    func setEffects(_ fx: [String: Any]) {
        let s = (fx["speed"] as? NSNumber)?.floatValue ?? 1
        speed = max(0.5, min(2, s))
        let keepPitch = fx["keepPitch"] as? Bool ?? true
        player?.currentItem?.audioTimePitchAlgorithm = keepPitch ? .timeDomain : .varispeed
        if let p = player, p.rate > 0 { p.rate = speed }
    }

    private func report(ended: Bool = false) {
        guard let p = player, let item = p.currentItem else {
            onState?(["currentTime": 0, "duration": 0, "isPlaying": false, "isBuffering": false, "ended": ended])
            return
        }
        let t = CMTimeGetSeconds(p.currentTime())
        let d = CMTimeGetSeconds(item.duration)
        let playing = p.timeControlStatus != .paused && !ended
        onState?([
            "currentTime": t.isFinite ? t : 0,
            "duration": d.isFinite ? d : 0,
            "isPlaying": playing,
            "isBuffering": p.timeControlStatus == .waitingToPlayAtSpecifiedRate,
            "ended": ended,
        ])
    }
}

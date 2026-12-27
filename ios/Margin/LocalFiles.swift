import UIKit
import AVFoundation
import CryptoKit
import UniformTypeIdentifiers

/// The user's own audio files (Your Files), same idea as electron/localFiles.ts.
///
/// iOS apps can't keep reading a folder of the Files app, so Margin keeps its
/// own copy of what the user adds, in Documents/Music (visible in Files ›
/// On My iPhone › Margin, where files can also be dropped). That folder is
/// scanned; tags come from AVFoundation. Each file becomes a track
/// `local:<hash>`, played by LocalPlayer. Covers are saved small and shown to
/// the interface at margin://app/local-covers/<hash>.jpg (AppSchemeHandler).
final class LocalFiles: NSObject, UIDocumentPickerDelegate {
    private struct Entry: Codable {
        let path: String // relative to the music folder
        let modified: Double
        let track: [String: String?]
        let duration: Double
    }

    private let fm = FileManager.default
    let musicDir: URL
    let coverDir: URL
    private let store: URL
    private var files: [String: Entry] = [:]
    private var scanning = false
    private var rescanAgain = false
    private var waiting: [([String: Any]) -> Void] = []
    private var picked: (([String: Any]) -> Void)?
    private let queue = DispatchQueue(label: "margin.local")
    /// Sends the library to the interface when it changes
    var onChange: (([String: Any]) -> Void)?

    override init() {
        let docs = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        musicDir = docs.appendingPathComponent("Music", isDirectory: true)
        coverDir = support.appendingPathComponent("local-covers", isDirectory: true)
        store = support.appendingPathComponent("local-library.json")
        super.init()
        try? fm.createDirectory(at: musicDir, withIntermediateDirectories: true)
        try? fm.createDirectory(at: coverDir, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: store),
           let saved = try? JSONDecoder().decode([String: Entry].self, from: data) {
            files = saved
        }
    }

    func url(of videoId: String) -> URL? {
        guard let e = files[videoId] else { return nil }
        return musicDir.appendingPathComponent(e.path)
    }

    /// Cover of a track as a file (for the lock screen), from its interface URL
    func coverFile(_ url: String) -> URL? {
        guard let range = url.range(of: "/local-covers/") else { return nil }
        let name = url[range.upperBound...].split(separator: "?").first.map(String.init) ?? ""
        let file = coverDir.appendingPathComponent(name)
        return name.isEmpty || !fm.fileExists(atPath: file.path) ? nil : file
    }

    /// Top folders of the music folder, as the interface lists them
    private func folders() -> [String] {
        let items = (try? fm.contentsOfDirectory(at: musicDir, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])) ?? []
        var names = items.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
            .map { $0.lastPathComponent }
            .sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
        // loose files dropped in the Margin folder of the Files app
        if !names.contains(Self.looseName),
           items.contains(where: { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) != true }) {
            names.insert(Self.looseName, at: 0)
        }
        return names
    }
    private static let looseName = "Songs"

    func library() -> [String: Any] {
        let tracks = files.values
            .map { e -> [String: Any] in
                var t: [String: Any] = [:]
                for (k, v) in e.track { t[k] = v ?? NSNull() }
                t["duration"] = Int(e.duration.rounded())
                return t
            }
            .sorted { a, b in
                let ka = [a["artist"], a["album"], a["title"]].map { ($0 as? String ?? "").lowercased() }
                let kb = [b["artist"], b["album"], b["title"]].map { ($0 as? String ?? "").lowercased() }
                return ka.lexicographicallyPrecedes(kb)
            }
        return ["folders": folders(), "tracks": tracks, "mediaBase": "", "scanning": scanning]
    }

    // MARK: - Adding music

    func add(from controller: UIViewController, done: @escaping ([String: Any]) -> Void) {
        picked?(library())
        picked = done
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.audio, .folder], asCopy: false)
        picker.allowsMultipleSelection = true
        picker.delegate = self
        controller.present(picker, animated: true)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let done = picked
        picked = nil
        queue.async { [self] in
            for url in urls { copyIn(url) }
            DispatchQueue.main.async { self.rescan(done) }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picked?(library())
        picked = nil
    }

    /// A folder goes in as Music/<its name>, a song in Music/Songs
    private func copyIn(_ url: URL) {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let isDir = (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
        let parent = isDir ? musicDir : musicDir.appendingPathComponent(Self.looseName, isDirectory: true)
        try? fm.createDirectory(at: parent, withIntermediateDirectories: true)
        var target = parent.appendingPathComponent(url.lastPathComponent)
        if isDir {
            var n = 2
            while fm.fileExists(atPath: target.path) {
                target = parent.appendingPathComponent("\(url.lastPathComponent) \(n)")
                n += 1
            }
        } else if fm.fileExists(atPath: target.path) {
            return // the same song is already there
        }
        // the system may still be downloading it from iCloud: coordinate the read
        var error: NSError?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &error) { readable in
            do {
                try fm.copyItem(at: readable, to: target)
            } catch {
                DebugLog.add("local: can't copy \(url.lastPathComponent): \(error.localizedDescription)")
            }
        }
        if let error = error { DebugLog.add("local: can't read \(url.lastPathComponent): \(error.localizedDescription)") }
    }

    /// Deletes Margin's copy of a folder, after asking.
    func remove(_ folder: String, from controller: UIViewController, done: @escaping ([String: Any]) -> Void) {
        let loose = folder == Self.looseName
        let alert = UIAlertController(
            title: loose ? "Delete these songs from Margin?" : "Delete “\(folder)” from Margin?",
            message: "This deletes Margin’s copy of the files. Your originals in the Files app aren’t touched.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [self] _ in done(library()) })
        alert.addAction(UIAlertAction(title: "Delete", style: .destructive) { [self] _ in
            if loose {
                let items = (try? fm.contentsOfDirectory(at: musicDir, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
                for item in items where (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) != true {
                    try? fm.removeItem(at: item)
                }
            }
            let dir = musicDir.appendingPathComponent(folder, isDirectory: true)
            if !folder.contains("/"), !folder.hasPrefix(".") { try? fm.removeItem(at: dir) }
            rescan(done)
        })
        controller.present(alert, animated: true)
    }

    // MARK: - Reading the music folder

    func rescan(_ done: (([String: Any]) -> Void)? = nil) {
        if let done = done { waiting.append(done) }
        if scanning {
            rescanAgain = true
            return
        }
        scanning = true
        let known = files
        queue.async { [self] in
            var next: [String: Entry] = [:]
            var changed = 0
            let keys: [URLResourceKey] = [.isRegularFileKey, .contentModificationDateKey]
            let walker = fm.enumerator(at: musicDir, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])
            let base = musicDir.standardizedFileURL.path
            while let url = walker?.nextObject() as? URL {
                guard Self.audioExt.contains(url.pathExtension.lowercased()),
                      let values = try? url.resourceValues(forKeys: Set(keys)), values.isRegularFile == true
                else { continue }
                let full = url.standardizedFileURL.path
                guard full.hasPrefix(base + "/") else { continue }
                let path = String(full.dropFirst(base.count + 1))
                let id = Self.id(for: path)
                let modified = values.contentModificationDate?.timeIntervalSince1970 ?? 0
                if let old = known[id], old.modified == modified, old.path == path {
                    next[id] = old
                    continue
                }
                next[id] = readTrack(url, path: path, id: id, modified: modified)
                changed += 1
                if changed % 40 == 0 {
                    let partial = next
                    DispatchQueue.main.async {
                        self.files = partial
                        self.onChange?(self.library())
                    }
                }
            }
            if let data = try? JSONEncoder().encode(next) { try? data.write(to: store) }
            DispatchQueue.main.async {
                self.files = next
                self.scanning = false
                let lib = self.library()
                self.onChange?(lib)
                let callbacks = self.waiting
                self.waiting = []
                callbacks.forEach { $0(lib) }
                if self.rescanAgain {
                    self.rescanAgain = false
                    self.rescan()
                }
            }
        }
    }

    private func readTrack(_ url: URL, path: String, id: String, modified: Double) -> Entry {
        let name = url.deletingPathExtension().lastPathComponent
        let parts = name.components(separatedBy: " - ")
        var title = parts.count > 1 ? parts.dropFirst().joined(separator: " - ") : name
        var artist = parts.count > 1 ? parts[0] : "Unknown artist"
        var album: String?
        var picture: Data?

        let asset = AVURLAsset(url: url)
        let duration = CMTimeGetSeconds(asset.duration)
        for item in asset.commonMetadata {
            guard let key = item.commonKey else { continue }
            switch key {
            case .commonKeyTitle: if let v = item.stringValue?.trimmed { title = v }
            case .commonKeyArtist: if let v = item.stringValue?.trimmed { artist = v }
            case .commonKeyAlbumName: if let v = item.stringValue?.trimmed { album = v }
            case .commonKeyArtwork: if picture == nil { picture = item.dataValue }
            default: break
            }
        }
        if picture == nil {
            let dir = url.deletingLastPathComponent()
            for c in Self.folderCovers {
                if let data = try? Data(contentsOf: dir.appendingPathComponent(c)) {
                    picture = data
                    break
                }
            }
        }
        let hash = String(id.dropFirst("local:".count))
        let coverFile = coverDir.appendingPathComponent("\(hash).jpg")
        var cover = ""
        if let data = picture, let image = UIImage(data: data), let small = Self.shrink(image).jpegData(compressionQuality: 0.88) {
            try? small.write(to: coverFile)
            cover = "margin://app/local-covers/\(hash).jpg?v=\(Int(Date().timeIntervalSince1970))"
        } else {
            try? fm.removeItem(at: coverFile)
        }
        let secs = duration.isFinite ? max(0, duration) : 0
        let s = Int(secs.rounded())
        return Entry(
            path: path,
            modified: modified,
            track: [
                "videoId": id,
                "title": title,
                "artist": artist,
                "album": album,
                "durationText": "\(s / 60):\(String(format: "%02d", s % 60))",
                "thumbnail": cover,
                "thumbnailHd": cover,
            ],
            duration: secs
        )
    }

    private static func shrink(_ image: UIImage) -> UIImage {
        let side = max(image.size.width, image.size.height)
        guard side > 600 else { return image }
        let scale = 600 / side
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    private static let audioExt: Set<String> = ["mp3", "m4a", "aac", "flac", "wav", "aiff", "aif", "caf", "alac", "mp4"]
    private static let folderCovers = ["cover.jpg", "folder.jpg", "front.jpg", "album.jpg", "cover.png", "folder.png"]

    static func id(for path: String) -> String {
        let digest = Insecure.SHA1.hash(data: Data(path.lowercased().utf8))
        return "local:" + digest.map { String(format: "%02x", $0) }.joined().prefix(16)
    }
}

private extension String {
    /// nil when empty
    var trimmed: String? {
        let t = trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}

import Foundation
import WebKit

/// Serves the interface (the React build, copied into the app as `web/`) at
/// margin://app/…, so the page has a real origin: module scripts and
/// localStorage work as on a website.
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "margin"
    static let startURL = URL(string: "margin://app/index.html")!

    private let root: URL
    /// covers of Your Files (LocalFiles), at margin://app/local-covers/…
    private let covers: URL?

    init(root: URL, covers: URL? = nil) {
        self.root = root.standardizedFileURL
        self.covers = covers?.standardizedFileURL
    }

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json",
        "svg": "image/svg+xml",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "webp": "image/webp",
        "ico": "image/x-icon",
        "woff": "font/woff",
        "woff2": "font/woff2",
        "txt": "text/plain; charset=utf-8",
    ]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        var base = root
        if let covers = covers, path.hasPrefix("/local-covers/") {
            base = covers
            path = String(path.dropFirst("/local-covers".count))
        }
        let file = base.appendingPathComponent(String(path.dropFirst())).standardizedFileURL

        guard file.path.hasPrefix(base.path + "/"), let data = try? Data(contentsOf: file) else {
            let response = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(Data())
            urlSchemeTask.didFinish()
            return
        }

        let mime = Self.mimeTypes[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let headers = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-cache",
        ]
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

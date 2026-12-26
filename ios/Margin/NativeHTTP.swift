import Foundation

/// Network requests for the interface (search, radio, lyrics). Done here rather
/// than with the page's fetch: no CORS, and any header can be set.
enum NativeHTTP {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        return URLSession(configuration: config)
    }()

    /// `args`: url, method, headers, body. Answers `{ status, body }` (body as text).
    static func request(_ args: [String: Any], done: @escaping (Any?, String?) -> Void) {
        guard let text = args["url"] as? String, let url = URL(string: text) else {
            done(nil, "Bad URL")
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = args["method"] as? String ?? "GET"
        if let headers = args["headers"] as? [String: Any] {
            for (name, value) in headers {
                if let value = value as? String { request.setValue(value, forHTTPHeaderField: name) }
            }
        }
        if let body = args["body"] as? String {
            request.httpBody = body.data(using: .utf8)
        }

        session.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                if let error = error {
                    done(nil, error.localizedDescription)
                    return
                }
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                done(["status": status, "body": body], nil)
            }
        }.resume()
    }
}

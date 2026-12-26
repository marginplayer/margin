import Security
import UIKit
import WebKit

/// "Sign in with Discord": shows Margin's sign-in page (then Discord's) in a
/// sheet. At the end the Margin API redirects to
/// http://127.0.0.1:<port>/callback#token=…&nonce=… (the desktop app runs a
/// small server there). Here that redirect is caught before it loads, and its
/// URL goes back to the interface (src/ios/account.ts), which checks the nonce.
final class DiscordLogin: UIViewController, WKNavigationDelegate, UIAdaptivePresentationControllerDelegate {
    private let url: URL
    private let callbackPrefix: String
    private var done: ((String?, String?) -> Void)?
    private let web: WKWebView

    init(url: URL, callbackPrefix: String, done: @escaping (String?, String?) -> Void) {
        self.url = url
        self.callbackPrefix = callbackPrefix
        self.done = done
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // keeps the Discord login for next time
        web = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    /// Shows the sheet over `parent`.
    func present(from parent: UIViewController) {
        let nav = UINavigationController(rootViewController: self)
        nav.presentationController?.delegate = self
        parent.present(nav, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Sign in with Discord"
        view.backgroundColor = UIColor(red: 0.07, green: 0.06, blue: 0.08, alpha: 1)
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel, target: self, action: #selector(cancelTapped))
        web.navigationDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        DebugLog.add("login: opening the sign-in page")
        web.load(URLRequest(url: url))
    }

    @objc private func cancelTapped() { cancel() }

    func cancel() { finish(nil, "cancelled") }

    private func finish(_ url: String?, _ error: String?) {
        guard let done = done else { return }
        self.done = nil
        web.stopLoading()
        if presentingViewController != nil || navigationController?.presentingViewController != nil {
            (navigationController ?? self).dismiss(animated: true)
        }
        done(url, error)
    }

    private func catchCallback(_ url: URL?) -> Bool {
        guard let text = url?.absoluteString, text.hasPrefix(callbackPrefix) else { return false }
        DebugLog.add("login: got the answer")
        finish(text, nil)
        return true
    }

    // MARK: WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        decisionHandler(catchCallback(navigationAction.request.url) ? .cancel : .allow)
    }

    func webView(_ webView: WKWebView, didReceiveServerRedirectForProvisionalNavigation navigation: WKNavigation!) {
        if catchCallback(webView.url) { webView.stopLoading() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failed = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL
        if !catchCallback(failed) {
            DebugLog.add("login: page error \(error.localizedDescription)")
        }
    }

    // MARK: swiped down

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        cancel()
    }
}

/// The account session (a token signed by Margin's API), in the Keychain.
enum AccountToken {
    private static let service = "com.marginplayer.app.account"

    static func get() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
           let data = item as? Data {
            return String(data: data, encoding: .utf8)
        }
        return UserDefaults.standard.string(forKey: service)
    }

    static func set(_ token: String?) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        SecItemDelete(query as CFDictionary)
        UserDefaults.standard.removeObject(forKey: service)
        guard let token = token, let data = token.data(using: .utf8) else { return }
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        if SecItemAdd(add as CFDictionary, nil) != errSecSuccess {
            // no Keychain access (unusual signing): keep it in the app's settings
            UserDefaults.standard.set(token, forKey: service)
        }
    }
}

import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = MainViewController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

/// JSON text of any value (string, number, dictionary…), for JavaScript calls.
func jsJSON(_ value: Any?) -> String {
    let wrapped: [Any] = [value ?? NSNull()]
    guard JSONSerialization.isValidJSONObject(wrapped),
          let data = try? JSONSerialization.data(withJSONObject: wrapped),
          let text = String(data: data, encoding: .utf8)
    else { return "null" }
    // "[x]" -> "x"
    return String(text.dropFirst().dropLast())
}

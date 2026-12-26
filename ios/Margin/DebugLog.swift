import UIKit

/// What happened with the player, the audio session and the app's state, kept
/// in memory. Shake the phone to see it (and copy it), since there is no Mac
/// to read the console.
enum DebugLog {
    private static var lines: [String] = []
    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss.SSS"
        return f
    }()

    static func add(_ message: String) {
        let line = "\(formatter.string(from: Date()))  \(message)"
        print(line)
        let append = {
            lines.append(line)
            if lines.count > 600 { lines.removeFirst(lines.count - 600) }
        }
        if Thread.isMainThread { append() } else { DispatchQueue.main.async(execute: append) }
    }

    static var text: String { lines.joined(separator: "\n") }
}

/// Full-screen view of the log, with Copy and Close.
final class DebugLogViewController: UIViewController {
    private let textView = UITextView()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.06, alpha: 1)

        textView.isEditable = false
        textView.backgroundColor = .clear
        textView.textColor = UIColor(white: 0.9, alpha: 1)
        textView.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        textView.text = DebugLog.text.isEmpty ? "(empty)" : DebugLog.text

        func button(_ title: String, _ action: Selector) -> UIButton {
            var cfg = UIButton.Configuration.filled()
            cfg.title = title
            cfg.baseBackgroundColor = UIColor(red: 1, green: 0.3, blue: 0.49, alpha: 1)
            cfg.cornerStyle = .capsule
            let b = UIButton(configuration: cfg)
            b.addTarget(self, action: action, for: .touchUpInside)
            return b
        }
        let buttons = UIStackView(arrangedSubviews: [
            button("Copy", #selector(copyLog)), button("Close", #selector(close)),
        ])
        buttons.spacing = 12
        buttons.distribution = .fillEqually

        let stack = UIStackView(arrangedSubviews: [textView, buttons])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let end = NSRange(location: max(0, textView.text.count - 1), length: 1)
        textView.scrollRangeToVisible(end)
    }

    @objc private func copyLog() {
        UIPasteboard.general.string = DebugLog.text
    }

    @objc private func close() {
        dismiss(animated: true)
    }
}

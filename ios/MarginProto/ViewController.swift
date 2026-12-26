import UIKit

/// One screen: start / stop the test song and see what happened while locked.
final class ViewController: UIViewController {
    private let player = Player()
    private let statusLabel = UILabel()
    private let resultLabel = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.08, green: 0.07, blue: 0.09, alpha: 1)

        // the player must be in the view hierarchy to play, but nobody needs to see it
        player.webView.alpha = 0.01
        player.webView.isUserInteractionEnabled = false
        view.addSubview(player.webView)

        func label(_ size: CGFloat, _ color: UIColor, bold: Bool = false) -> UILabel {
            let l = UILabel()
            l.font = bold ? .boldSystemFont(ofSize: size) : .systemFont(ofSize: size)
            l.textColor = color
            l.textAlignment = .center
            l.numberOfLines = 0
            return l
        }
        let light = UIColor(red: 0.96, green: 0.95, blue: 0.96, alpha: 1)
        let title = label(30, light, bold: true)
        title.text = "Margin"
        let subtitle = label(15, UIColor(white: 0.65, alpha: 1))
        subtitle.text = "Prototype: does the music keep playing with the phone locked?"
        let song = label(17, light)
        song.text = "\(Player.title) · \(Player.artist)"

        statusLabel.font = .systemFont(ofSize: 15)
        statusLabel.textColor = UIColor(red: 1, green: 0.3, blue: 0.49, alpha: 1)
        statusLabel.textAlignment = .center
        statusLabel.numberOfLines = 0
        resultLabel.font = .boldSystemFont(ofSize: 16)
        resultLabel.textColor = light
        resultLabel.textAlignment = .center
        resultLabel.numberOfLines = 0

        func button(_ text: String, _ action: Selector) -> UIButton {
            var cfg = UIButton.Configuration.filled()
            cfg.title = text
            cfg.baseBackgroundColor = UIColor(red: 1, green: 0.3, blue: 0.49, alpha: 1)
            cfg.cornerStyle = .capsule
            let b = UIButton(configuration: cfg)
            b.addTarget(self, action: action, for: .touchUpInside)
            return b
        }

        let stack = UIStackView(arrangedSubviews: [
            title, subtitle, song, statusLabel, resultLabel,
            button("Play", #selector(play)), button("Stop", #selector(stop)),
        ])
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])

        player.onChange = { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        statusLabel.text = player.status
        resultLabel.text = player.screenOffResult.isEmpty
            ? (player.running ? "Now lock your iPhone for a minute, then unlock it." : "")
            : player.screenOffResult
    }

    @objc private func play() { player.start() }
    @objc private func stop() { player.stop() }
}

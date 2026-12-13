import UIKit

/// Full-screen gate styled to match the OWEG website brand.
/// Replaces the Capacitor WebView and sends shoppers to https://oweg.in.
final class MaintenanceViewController: UIViewController {
    private let websiteURL = URL(string: AppMaintenanceConfig.websiteURLString)!

    // Brand tokens from oweg.in / storefront globals.css
    private let brandGreen = UIColor(red: 0x7A/255, green: 0xC9/255, blue: 0x43/255, alpha: 1) // #7AC943
    private let ink = UIColor(red: 0x17/255, green: 0x21/255, blue: 0x1B/255, alpha: 1) // #17211b
    private let surface = UIColor(red: 0xF6/255, green: 0xF9/255, blue: 0xF4/255, alpha: 1) // #f6f9f4

    private let topBar: UIView = {
        let view = UIView()
        view.backgroundColor = .black
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }()

    private let topBarLabel: UILabel = {
        let label = UILabel()
        label.text = "OWEG Online"
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        label.textColor = .white
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let logoView: UIImageView = {
        let imageView = UIImageView(image: UIImage(named: "OwegLogo"))
        imageView.contentMode = .scaleAspectFit
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.accessibilityLabel = "OWEG"
        return imageView
    }()


    private let titleLabel: UILabel = {
        let label = UILabel()
        label.text = AppMaintenanceConfig.title
        label.font = .systemFont(ofSize: 26, weight: .semibold)
        label.textColor = UIColor(red: 0x17/255, green: 0x21/255, blue: 0x1B/255, alpha: 1)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private let messageLabel: UILabel = {
        let label = UILabel()
        label.text = AppMaintenanceConfig.message
        label.font = .systemFont(ofSize: 16, weight: .regular)
        label.textColor = UIColor(red: 0x64/255, green: 0x70/255, blue: 0x67/255, alpha: 1)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }()

    private lazy var ctaButton: UIButton = {
        var config = UIButton.Configuration.filled()
        config.title = AppMaintenanceConfig.ctaTitle
        config.baseBackgroundColor = brandGreen
        config.baseForegroundColor = ink
        config.cornerStyle = .capsule
        config.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 22, bottom: 14, trailing: 22)
        // Keep title centered (logo lives above the copy, not in the CTA).
        config.imagePlacement = .leading
        config.titleAlignment = .center
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var outgoing = incoming
            outgoing.font = .systemFont(ofSize: 16, weight: .semibold)
            return outgoing
        }
        let button = UIButton(configuration: config)
        button.translatesAutoresizingMaskIntoConstraints = false
        return button
    }()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = surface

        topBar.addSubview(topBarLabel)
        view.addSubview(topBar)

        let stack = UIStackView(arrangedSubviews: [
            logoView,
            titleLabel,
            messageLabel,
            ctaButton,
        ])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        stack.setCustomSpacing(18, after: logoView)
        stack.setCustomSpacing(12, after: titleLabel)
        stack.setCustomSpacing(28, after: messageLabel)

        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: view.topAnchor),
            topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            topBar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 36),

            topBarLabel.centerXAnchor.constraint(equalTo: topBar.centerXAnchor),
            topBarLabel.bottomAnchor.constraint(equalTo: topBar.bottomAnchor, constant: -10),

            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor, constant: -8),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: 12),

            logoView.heightAnchor.constraint(equalToConstant: 44),
            logoView.widthAnchor.constraint(lessThanOrEqualToConstant: 200),

            ctaButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 52),
            ctaButton.widthAnchor.constraint(equalTo: stack.widthAnchor),
        ])

        ctaButton.addTarget(self, action: #selector(openWebsite), for: .touchUpInside)
    }

    @objc private func openWebsite() {
        UIApplication.shared.open(websiteURL, options: [:], completionHandler: nil)
    }
}
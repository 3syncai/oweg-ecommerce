import Foundation

/// Hardcoded maintenance gate for the live iOS App Store update.
/// Turn off by shipping a later build with `isEnabled = false` (or remove the SceneDelegate swap).
enum AppMaintenanceConfig {
    /// Keep true for this App Store release so every update user sees the gate.
    static let isEnabled = true

    static let title = "App update in progress"

    static let message =
        "We're updating the OWEG app. Please shop on our website until 20 Jan.\n\nTap below to continue shopping on oweg.in."

    static let ctaTitle = "Visit oweg.in"

    static let websiteURLString = "https://oweg.in"
}
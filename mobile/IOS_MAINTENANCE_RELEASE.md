# iOS maintenance release (OWEG Online 1.6)

## Now (this release)
- Existing App Store app only: **OWEG Online**
- Apple ID: `6450890944`
- Bundle ID: `in.oweg`
- Version: **1.6** (build **16**) — live was **1.5**
- App opens to native maintenance screen until **20 Jan**
- CTA opens `https://oweg.in` in Safari
- Website oweg.in is not modified

## Code touched
- `mobile/ios/App/App/AppMaintenanceConfig.swift` — flag + copy
- `mobile/ios/App/App/MaintenanceViewController.swift` — UI
- `mobile/ios/App/App/SceneDelegate.swift` — swap root VC when enabled
- `mobile/ios/App/App.xcodeproj/project.pbxproj` — bundle `in.oweg`, version 1.6 / 16

## Archive + upload (you)
1. Open `mobile/ios/App/App.xcworkspace` in Xcode (not `.xcodeproj`).
2. Select target **App** → Signing: team for live `in.oweg`.
3. Confirm Bundle Identifier = `in.oweg`, Version = 1.6, Build = 16.
4. Product → Destination → **Any iOS Device**.
5. Product → **Archive**.
6. Organizer → **Distribute App** → App Store Connect → Upload.
7. App Store Connect → OWEG Online → **+** iOS version **1.6** → select build → Submit for Review.
8. After approval → Release. Users who update see maintenance.

## Final goal (after 20 Jan)
1. Set `AppMaintenanceConfig.isEnabled = false`.
2. Bump version (e.g. 1.7) and ship again.
3. App loads **oweg.in** in the Capacitor WebView (normal storefront).
4. Users update → shop in-app again on the website we built.
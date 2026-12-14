import UIKit

/// The UIKit chrome SwiftUI draws through appearance proxies: a navigation bar's large title
/// (Today, Inventory, Sales) is set in the display face, Fraunces, in `textPrimary`, scaled with
/// Dynamic Type like `Typography.largeTitle`. Inline titles stay the system's SF Pro.
@MainActor
public enum BrandAppearance {
    private static var isInstalled = false

    /// Installs the appearance once, before the first navigation bar is made, and again when the
    /// text size changes (bars made after the change pick it up).
    public static func install() {
        guard !isInstalled else { return }
        isInstalled = true
        apply()
        NotificationCenter.default.addObserver(
            forName: UIContentSizeCategory.didChangeNotification,
            object: nil,
            queue: .main,
        ) { _ in
            MainActor.assumeIsolated { apply() }
        }
    }

    static func apply() {
        _ = BrandFont.isRegistered
        guard let base = UIFont(name: BrandFont.postScriptName, size: 34) else { return }
        let font = UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: base)
        UINavigationBar.appearance().largeTitleTextAttributes = [
            .font: font,
            .foregroundColor: Palette.textPrimary.uiColor,
        ]
        // A bar's large title and search field start at the bar's side margin, which UIKit
        // measures from the window's edge: beside the sidebar (an iPad's wide window) the bar
        // starts 280 points in, so that margin was nothing and "Today" sat flush against the
        // sidebar while the cards under it were set in. The screen margin is the least a bar
        // keeps on each side; where the system's is wider (a large iPhone), the system's stands.
        UINavigationBar.appearance().layoutMargins = UIEdgeInsets(
            top: 0,
            left: Spacing.md,
            bottom: 0,
            right: Spacing.md,
        )
    }
}

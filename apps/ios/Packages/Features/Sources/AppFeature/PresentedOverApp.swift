import UIKit

/// Whether anything is up over the app's own screens now: a sheet, a full-screen cover, an
/// alert. A sheet cannot open over one that is already open, so what opens by itself (a failed
/// listing's details, docs/features/failed-posts.md) waits until nothing is.
@MainActor
enum PresentedOverApp {
    static var isAnything: Bool {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .contains { $0.rootViewController?.presentedViewController != nil }
    }
}

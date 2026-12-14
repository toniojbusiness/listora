import Core
import DesignSystem
import SwiftUI

/// Said above the pickups while they are the copy saved on this device (docs/features/offline.md):
/// when it was saved, and that a new pickup or giving an item back needs the internet. The days
/// left are still counted from today.
struct PickupsSavedCopyBanner: View {
    let copy: SavedCopy?
    let retry: @MainActor () -> Void

    var body: some View {
        if let copy {
            Banner(
                SavedCopy.title,
                message: "\(copy.message()) \(NeedsInternet.changes)",
                tone: .neutral,
                systemImage: SavedCopy.systemImage,
                action: .init(SavedCopy.retryTitle, handler: retry),
                identifier: "pickups.savedCopy",
            )
        }
    }
}

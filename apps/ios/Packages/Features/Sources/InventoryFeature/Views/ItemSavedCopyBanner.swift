import Core
import DesignSystem
import SwiftUI

/// Said on the item screen while the item shown is the copy saved on this device
/// (docs/features/offline.md): when it was saved, and that changing a listing needs the internet.
struct ItemSavedCopyBanner: View {
    let model: ItemDetailModel

    var body: some View {
        if let copy = model.savedCopy {
            Banner(
                SavedCopy.title,
                message: "\(copy.message()) \(NeedsInternet.changes)",
                tone: .neutral,
                systemImage: SavedCopy.systemImage,
                action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                identifier: "item.savedCopy",
            )
        }
    }
}

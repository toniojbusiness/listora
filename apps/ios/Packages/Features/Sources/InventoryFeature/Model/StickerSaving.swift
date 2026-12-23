import APIClient
import Core
import Foundation
import ListoraAPI

/// Saving an item's sticker as a file (Pack check's, docs/features/pack-check.md, "Saving a
/// sticker as a file"), handed over by `AppDependencies` so the two features never import each
/// other. Without it the lists offer no "Save sticker".
@MainActor
public struct StickerSaving {
    /// Saves one item's sticker. It returns once the file is written, or once what stands in the
    /// way is on screen (the first save's question, a folder that cannot be opened).
    let save: @MainActor (StickerSource) async -> Void

    public init(save: @escaping @MainActor (StickerSource) async -> Void) {
        self.save = save
    }
}

extension InventoryEnvironment {
    /// A list's item as a sticker to save. A list does not hold the item's bin, which the sticker
    /// prints, so the item is read when the sticker is made (from this device's saved copy with
    /// no connection, as the item's screen reads it): the sticker is then exactly the one the
    /// item's screen prints. The read is all it does: nothing of the item changes.
    func stickerSource(for item: ItemSummary) -> StickerSource {
        let itemID = item.id
        return StickerSource(
            id: itemID,
            name: item.clientCode ?? item.title ?? "this item",
        ) { [service] () async throws(StickerSourceFailure) in
            do throws(APIFailure) {
                return try await StickerRequest(OfflineRead.saved { try await service.item(id: itemID) }.value)
            } catch {
                throw StickerSourceFailure(message: error.message)
            }
        }
    }
}

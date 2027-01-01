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
    /// Saves many items' stickers in one action: opens the sheet that asks how (a file each, or
    /// one PDF to print), then saves them all and says how it went.
    let saveAll: @MainActor ([StickerSource]) -> Void

    public init(
        save: @escaping @MainActor (StickerSource) async -> Void,
        saveAll: @escaping @MainActor ([StickerSource]) -> Void,
    ) {
        self.save = save
        self.saveAll = saveAll
    }
}

extension SelectionBar {
    /// The bar for the list's chosen items, with "Save stickers" where saving stickers was handed
    /// over.
    init(_ model: InventoryListModel, in environment: InventoryEnvironment, open: @escaping (BulkActionKind) -> Void) {
        var saveStickers: (@MainActor () -> Void)?
        if let saving = environment.stickerSaving {
            saveStickers = { saving.saveAll(model.selectedItems.map { environment.stickerSource(for: $0) }) }
        }
        self.init(chosen: model.selection.count, saveStickers: saveStickers, open: open)
    }
}

extension InventoryEnvironment {
    /// The stickers of a client page's items that are still for sale (a draft, ready, or listed, and
    /// not given back), every page of them, in the page's order: what sold or went back needs none.
    func stickersForSale(in scope: ClientScope) async throws(APIFailure) -> [StickerSource] {
        let query = InventoryQuery(owner: InventoryOwner(scope), sort: scope.itemSort)
        let items: [ItemSummary]
        do throws(APIFailure) {
            items = try await OfflineRead.saved { [service] in try await service.everyItem(query) }.value
        } catch {
            throw error
        }
        return items.filter(\.isForSale).map { stickerSource(for: $0) }
    }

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

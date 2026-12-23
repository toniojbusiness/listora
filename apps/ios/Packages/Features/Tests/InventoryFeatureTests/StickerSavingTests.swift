import APIClient
import Core
import Foundation
import Testing
@testable import InventoryFeature

/// "Save sticker" on a list's row (docs/features/pack-check.md, "Saving a sticker as a file"):
/// what Inventory hands over to be saved.
@MainActor
struct StickerSavingTests {
    let service = FakeInventoryService()

    private var environment: InventoryEnvironment {
        let copy = ListingCopyStore(directory: URL.temporaryDirectory.appending(path: "Saving-\(UUID().uuidString)"))
        return InventoryEnvironment(service: service, listingCopy: copy)
    }

    /// The item as the server holds it: a client's, in a bin.
    private func storedItem() -> Schemas.Item {
        var item = Fixtures.item()
        item.clientCode = "JR008"
        item.storageLocation = .init(id: "0199f0b4-0000-7000-8000-0000000000c1", code: "B-12", label: "Garage shelf 3")
        return item
    }

    @Test
    func `the sticker a row saves is the one the item's screen prints, bin and all`() async throws {
        let item = storedItem()
        service.item = item
        // The list's row knows the code and the title, not the bin.
        let row = Schemas.ItemSummary(item)
        let source = environment.stickerSource(for: row)
        let sticker = try await source.read()
        #expect(sticker == StickerRequest(item))
        #expect(sticker.locationCode == "B-12")
        #expect(sticker.clientCode == "JR008")
        #expect(source.id == item.id)
        #expect(source.name == "JR008")
    }

    @Test
    func `saving a sticker only reads the item: no item, code or listing is touched`() async throws {
        let item = storedItem()
        service.item = item
        _ = try await environment.stickerSource(for: Schemas.ItemSummary(item)).read()
        // One read of the item, and nothing else was asked of the server.
        #expect(service.calls == ["item"])
        #expect(service.replaced.isEmpty)
        #expect(service.deleted.isEmpty)
        #expect(service.requests.isEmpty)
        #expect(service.createdOn.isEmpty)
        #expect(service.item == item)
    }

    @Test
    func `an item that cannot be read says why, in the server's words`() async {
        service.failingCall = "item"
        service.failure = APIFailure(statusCode: 404, code: "not_found", message: "Item not found.", retryable: false)
        let source = environment.stickerSource(for: Fixtures.summary(id: Fixtures.itemID, sku: "AJ-000184"))
        await #expect(throws: StickerSourceFailure(message: "Item not found.")) {
            _ = try await source.read()
        }
    }

    @Test
    func `an item with no code is named by its title in a sentence`() {
        let source = environment.stickerSource(for: Fixtures.summary(id: Fixtures.itemID, sku: "AJ-000184"))
        #expect(source.name == "Item AJ-000184")
    }

    @Test
    func `the lists offer Save sticker only once it was handed over`() {
        let environment = environment
        #expect(!environment.offersStickerSaving)
        environment.stickerSaving = StickerSaving { _ in }
        #expect(environment.offersStickerSaving)
    }
}

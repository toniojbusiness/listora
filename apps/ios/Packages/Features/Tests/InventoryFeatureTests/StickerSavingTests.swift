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
        environment.stickerSaving = StickerSaving(save: { _ in }, saveAll: { _ in })
        #expect(environment.offersStickerSaving)
    }

    @Test
    func `the selection bar's Save stickers hands over the chosen items, to be read and never written`() async throws {
        var first = storedItem()
        first.id = "0199f0b4-0000-7000-8000-0000000000d1"
        var second = storedItem()
        second.id = "0199f0b4-0000-7000-8000-0000000000d2"
        second.clientCode = "JR009"
        service.itemsByID = [first.id: first, second.id: second]
        service.pages = [ItemPage(items: [Schemas.ItemSummary(first), Schemas.ItemSummary(second)], nextCursor: nil)]
        let environment = environment
        var handed: [StickerSource] = []
        environment.stickerSaving = StickerSaving(save: { _ in }, saveAll: { handed = $0 })
        let list = environment.makeListModel()
        await list.load()
        list.startSelecting()
        list.toggleAll()

        let bar = SelectionBar(list, in: environment) { _ in }
        #expect(bar.chosen == 2)
        // Called on its own line: called on `#require`'s result, Swift 6.2.4's type checker crashes.
        let saveStickers = try #require(bar.saveStickers)
        saveStickers()
        #expect(handed.map(\.id) == [first.id, second.id])
        // Nothing was read to hand them over; each read is one read of its item.
        let callsBefore = service.calls
        let stickers = try await [handed[0].read(), handed[1].read()]
        #expect(stickers.map(\.clientCode) == ["JR008", "JR009"])
        #expect(Array(service.calls.dropFirst(callsBefore.count)) == ["item", "item"])
        #expect(service.replaced.isEmpty)
        #expect(service.deleted.isEmpty)
        #expect(service.requests.isEmpty)
    }

    @Test
    func `without the hand-over the selection bar has no Save stickers`() {
        let environment = environment
        let bar = SelectionBar(environment.makeListModel(), in: environment) { _ in }
        #expect(bar.saveStickers == nil)
    }
}

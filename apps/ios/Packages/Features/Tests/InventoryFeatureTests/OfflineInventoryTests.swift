import APIClient
import Core
import Foundation
import Testing
@testable import InventoryFeature

/// Inventory and an item's screen with no connection (docs/features/offline.md): what was read
/// last is shown with when it was saved, and nothing that changes a listing starts without the
/// screen saying it needs the internet.
@MainActor
struct OfflineInventoryTests {
    private let server = OfflineServer()
    private let defaults: UserDefaults

    init() throws {
        defaults = try #require(UserDefaults(suiteName: "offline-inventory-\(UUID().uuidString)"))
    }

    private var service: APIInventoryService {
        APIInventoryService(client: server.api.client)
    }

    private func serve() {
        let items = [Fixtures.summary(id: "item-1", sku: "AJ-000001"), Fixtures.summary(id: "item-2", sku: "AJ-000002")]
        server.answer("/v1/items", with: Schemas.ItemPage(data: items))
        server.answer("/v1/items/\(Fixtures.itemID)", with: Fixtures.item())
        server.answer("/v1/connections", json: #"{"data":[]}"#)
        server.answer("/v1/clients", json: #"{"data":[],"unsortedItemCount":0,"ownItemCount":2}"#)
    }

    @Test
    func `the inventory shows the saved items with no connection, and the server's again once it is back`(
    ) async throws {
        serve()
        let online = InventoryListModel(service: service, defaults: defaults)
        await online.load()
        #expect(online.items.map(\.id) == ["item-1", "item-2"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = InventoryListModel(service: service, defaults: defaults)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.items.map(\.id) == ["item-1", "item-2"])
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `from a saved copy no items are chosen for a change: every change needs the server`() async {
        serve()
        let online = InventoryListModel(service: service, defaults: defaults)
        await online.load()
        server.cutConnection()
        let offline = InventoryListModel(service: service, defaults: defaults)
        await offline.load()

        offline.startSelecting(with: "item-1")

        #expect(!offline.isSelecting)
        #expect(offline.selection.isEmpty)
    }

    @Test
    func `a search never run with a connection has no copy, and says Listora cannot be reached`() async {
        serve()
        let online = InventoryListModel(service: service, defaults: defaults)
        await online.load()
        server.cutConnection()

        let offline = InventoryListModel(service: service, defaults: defaults)
        offline.query.search = "coat"
        await offline.load()

        #expect(offline.items.isEmpty)
        #expect(offline.savedCopy == nil)
        #expect(offline.phase == .failed(message: "Can't reach Listora. Check your connection."))
    }

    @Test
    func `an item opened before shows from the saved copy`() async {
        serve()
        let online = ItemDetailModel(itemID: Fixtures.itemID, service: service)
        await online.load()
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = ItemDetailModel(itemID: Fixtures.itemID, service: service)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.item?.details.title == "Levi's Trucker Denim Jacket")
        #expect(offline.item?.details.listPrice == Fixtures.usd(4500))
        #expect(offline.savedCopy != nil)
    }

    @Test
    func `a listing change from a saved copy does not start, and says it needs the internet`() async {
        serve()
        let online = ItemDetailModel(itemID: Fixtures.itemID, service: service)
        await online.load()
        server.cutConnection()
        let model = ItemDetailModel(itemID: Fixtures.itemID, service: service)
        await model.load()

        #expect(await model.canStartChange() == false)
        #expect(model.notice == "Posting to a marketplace needs the internet. Try again once you're back online.")

        // Back online the item is read again first, and the change starts on what the server has.
        model.notice = nil
        server.restoreConnection()
        #expect(await model.canStartChange())
        #expect(model.savedCopy == nil)
        #expect(model.notice == nil)
    }
}

import Core
import Foundation
import Testing
@testable import InventoryFeature

/// Her place in Inventory (docs/features/inventory.md, "A long list"): the search, the filters,
/// and how far down she was come back after the system ended the app in the background, and rows
/// that arrive above her never move what she is looking at. Every item is invented.
@MainActor
struct InventoryPlaceTests {
    private let service = FakeInventoryService()
    private let defaults: UserDefaults
    private let client = ClientReference(id: "c1", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "teal")

    init() throws {
        defaults = try #require(UserDefaults(suiteName: "InventoryPlaceTests-\(UUID().uuidString)"))
    }

    /// The app as it starts: another model over the same settings.
    private func launch() -> InventoryListModel {
        InventoryListModel(service: service, defaults: defaults, keepsPlace: true)
    }

    /// She scrolled until `ids` are the rows on screen, each 100 points under the last, the first
    /// `top` points under the top of the list, and stopped.
    private func rest(_ model: InventoryListModel, on ids: [String], top: Double = 12) async {
        model.scroll.startedScrolling()
        model.scroll.isAtTop = false
        for (index, id) in ids.enumerated() {
            await model.rowAppeared(id)
            model.scroll.rowMoved(id, to: .init(top: top + Double(index) * 100, height: 100))
        }
        model.stoppedScrolling()
    }

    private func change(_ change: (inout FakeItemList) -> Void) {
        var list = service.list ?? FakeItemList([])
        change(&list)
        service.list = list
    }

    private func row(_ id: String, top: Double = 12) -> InventoryScroll.Target {
        .row(.init(itemID: id, span: .init(top: top, height: 100)))
    }

    // MARK: After the app was ended

    @Test
    func `the search, the filters, the order, and the place come back when the app starts again`() async {
        service.list = FakeItemList(count: 200)
        let before = launch()
        before.query.search = "wool"
        before.query.filter = .listed
        before.query.marketplace = .depop
        before.query.brand = "Acme"
        before.query.owner = .client(client)
        before.query.sort = .priceHigh
        await before.load()
        await before.loadMore()
        await before.loadMore()
        await rest(before, on: ["i120", "i121", "i122"])

        let after = launch()
        #expect(after.query.search == "wool")
        #expect(after.query.filter == .listed)
        #expect(after.query.marketplace == .depop)
        #expect(after.query.brand == "Acme")
        #expect(after.query.owner?.clientID == "c1")
        #expect(after.query.owner?.title == "Client 1")
        #expect(after.query.sort == .priceHigh)
        await after.load()
        #expect(after.items.contains { $0.id == "i120" })
        #expect(after.scroll.request?.target == row("i120"))
        #expect(after.countLabel == "150 of 200 items")
        #expect(service.calls.allSatisfy { $0.hasPrefix("items") }, "her place is only read back: \(service.calls)")
    }

    @Test
    func `the place still stands when the app is ended again before she scrolls`() async {
        service.list = FakeItemList(count: 200)
        let first = launch()
        await first.load()
        await first.loadMore()
        await rest(first, on: ["i80", "i81"])
        for _ in 1 ... 2 {
            let again = launch()
            await again.load()
            // As the screen is first drawn it says it is not scrolling.
            again.stoppedScrolling()
            #expect(again.scroll.request?.target == row("i80"))
        }
    }

    @Test
    func `with items added meanwhile the item is found again, and when it is gone the one in its row is`() async {
        service.list = FakeItemList(count: 200)
        let before = launch()
        await before.load()
        await before.loadMore()
        await rest(before, on: ["i60", "i61"])

        change { list in
            for number in 1 ... 45 {
                list.addFirst(Fixtures.summary(id: "new\(number)", sku: "AJ-9\(number)"))
            }
        }
        let after = launch()
        await after.load()
        #expect(after.scroll.request?.target == row("i60"), "found past where it was")

        await rest(after, on: ["i60", "i61"])
        change { $0.remove("i60") }
        let gone = launch()
        await gone.load()
        #expect(gone.scroll.request?.target == row("i61"), "i61 stands in the row i60 had")
    }

    @Test
    func `in the grid the item comes back in its own column`() async {
        service.list = FakeItemList(count: 200)
        let before = launch()
        before.scroll.columns = 4
        await before.load()
        await before.loadMore()
        // The 60th item: the last of its row of four.
        await rest(before, on: ["i60"])
        change { $0.addFirst(Fixtures.summary(id: "new", sku: "AJ-901")) }

        let after = launch()
        await after.load()
        // The screen says how many fit once it is laid out: as many as before.
        after.scroll.columns = 4
        #expect(after.items.firstIndex { $0.id == "i60" } == 60)
        #expect(after.scroll.column(of: 60) == 3)
        #expect(after.scroll.leadingGaps == 3)
        // Turned, or another width: every row is laid out again, with no gap.
        after.scroll.columns = 6
        #expect(after.scroll.leadingGaps == 0)
    }

    @Test
    func `another filter starts at its top, also after the app starts again`() async {
        service.list = FakeItemList(count: 200)
        let before = launch()
        await before.load()
        await before.loadMore()
        await rest(before, on: ["i60"])
        before.query.filter = .sold

        let after = launch()
        await after.load()
        #expect(after.query.filter == .sold)
        #expect(after.scroll.request?.target == .top)
        #expect(after.items.count == 50)
    }

    @Test
    func `a client's name is never kept, comes back with the clients, and does not lose the place`() async throws {
        service.list = FakeItemList(count: 120)
        service.clientList = [client]
        let before = launch()
        before.query.owner = .client(client)
        await before.load()
        await before.loadMore()
        await rest(before, on: ["i70"])
        let kept = try #require(defaults.data(forKey: InventoryPlace.storageKey))
        #expect(try !#require(String(bytes: kept, encoding: .utf8)).contains("Jane"))

        let after = launch()
        await after.load()
        await after.loadClients()
        #expect(after.query.owner == .client(client))
        await after.load()
        #expect(after.scroll.request == .init(number: 1, target: row("i70")), "the list did not start over")
    }

    @Test
    func `signing out forgets it, and a client's page keeps none`() {
        service.list = FakeItemList(count: 60)
        let copy = ListingCopyStore(directory: URL.temporaryDirectory.appending(path: "Place-\(UUID().uuidString)"))
        let environment = InventoryEnvironment(service: service, listingCopy: copy, defaults: defaults)
        environment.makeListModel(scope: .client(client)).query.search = "coat"
        #expect(InventoryPlace.load(from: defaults) == nil)
        environment.makeListModel().query.search = "coat"
        #expect(InventoryPlace.load(from: defaults)?.query.search == "coat")
        environment.signedOut()
        #expect(environment.makeListModel().query == InventoryQuery())
    }

    // MARK: Rows above her

    @Test
    func `an item added above her leaves what she is looking at where it is`() async {
        service.list = FakeItemList(count: 100)
        let model = launch()
        await model.load()
        await model.loadMore()
        await rest(model, on: ["i60", "i61", "i62"], top: 40)
        change { $0.addFirst(Fixtures.summary(id: "new", sku: "AJ-901")) }
        await model.refresh()
        #expect(model.items.first?.id == "new")
        #expect(model.scroll.request?.target == row("i60", top: 40))
        #expect(model.scroll.leadingGaps == 0, "a list of rows has no columns to keep")
    }

    @Test
    func `in the grid each item keeps its own column, however many come or go above`() async {
        service.list = FakeItemList(count: 100)
        let model = launch()
        model.scroll.columns = 4
        await model.load()
        await model.loadMore()
        await rest(model, on: ["i61", "i62"])
        let column = { (model.scroll.leadingGaps + (model.items.firstIndex { $0.id == "i61" } ?? 0)) % 4 }
        let before = column()

        change { $0.addFirst(Fixtures.summary(id: "new", sku: "AJ-901")) }
        await model.refresh()
        #expect(model.scroll.leadingGaps == 3)
        #expect(column() == before)
        change { $0.remove("i3"); $0.remove("i4"); $0.remove("new") }
        await model.refresh()
        #expect(model.scroll.leadingGaps == 2)
        #expect(column() == before)

        // Back where the first item shows, the empty cells go.
        model.scroll.startedScrolling()
        await model.rowAppeared("i1")
        model.stoppedScrolling()
        #expect(model.scroll.leadingGaps == 0)
    }

    @Test
    func `at the top a new item is shown, not kept out of sight`() async {
        service.list = FakeItemList(count: 60)
        let model = launch()
        await model.load()
        await model.rowAppeared("i1")
        model.scroll.rowMoved("i1", to: .init(top: 16, height: 100))
        change { $0.addFirst(Fixtures.summary(id: "new", sku: "AJ-901")) }
        await model.refresh()
        #expect(model.items.first?.id == "new")
        #expect(model.scroll.request == .init(number: 1, target: .top))
    }

    @Test
    func `while she scrolls a change above her waits until she stops`() async {
        service.list = FakeItemList(count: 100)
        let model = launch()
        await model.load()
        await model.loadMore()
        await rest(model, on: ["i60"])
        model.scroll.startedScrolling()
        change { $0.addFirst(Fixtures.summary(id: "new", sku: "AJ-901")) }
        await model.refresh()
        #expect(model.items.first?.id == "i1")
        model.stoppedScrolling()
        #expect(model.items.first?.id == "new")
        #expect(model.scroll.request?.target == row("i60"))
    }

    @Test
    func `when the item at the top of the screen goes, the next one stays where it is`() async {
        service.list = FakeItemList(count: 100)
        let model = launch()
        await model.load()
        await model.loadMore()
        await rest(model, on: ["i60", "i61"])
        change { $0.remove("i60"); $0.remove("i2") }
        await model.refresh()
        #expect(model.scroll.request?.target == row("i61", top: 112))
    }
}

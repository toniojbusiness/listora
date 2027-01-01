import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// A long Inventory list (docs/features/inventory.md, "A long list"): more loads as she scrolls,
/// what is loaded stays loaded, and a change shows in place. The fake pages its list as the
/// server does. Every item is invented.
@MainActor
@Suite("Inventory, a long list")
struct InventoryLongListTests {
    private let service = FakeInventoryService()
    private static let readAt = Date(timeIntervalSince1970: 1_800_000_000)

    private func model(of count: Int) -> InventoryListModel {
        service.list = FakeItemList(count: count)
        return InventoryListModel(service: service, now: { Self.readAt })
    }

    /// A list of `count` items with every page loaded, as after scrolling to its end.
    private func loaded(_ count: Int) async -> InventoryListModel {
        let model = model(of: count)
        await model.load()
        while model.hasMore {
            await model.loadMore()
        }
        #expect(model.items.count == count)
        return model
    }

    private func change(_ change: (inout FakeItemList) -> Void) {
        var list = service.list ?? FakeItemList([])
        change(&list)
        service.list = list
    }

    private var readsAgain: [ItemPageRequest] {
        service.pageRequests.filter { $0.until != nil }
    }

    @Test
    func `more items load by themselves before she reaches the end, and the list says how many`() async {
        let model = model(of: 130)
        await model.load()
        #expect(model.items.count == 50)
        #expect(model.countLabel == "50 of 130 items")
        #expect(service.pageRequests == [ItemPageRequest(includesTotal: true)])

        // Near the top nothing more is asked for.
        await model.rowAppeared("i10")
        #expect(service.pageRequests.count == 1)
        // Twenty rows from the end of what is loaded, the next page is.
        await model.rowAppeared("i31")
        #expect(model.items.count == 100)
        #expect(model.countLabel == "100 of 130 items")
        #expect(service.pageRequests.last == ItemPageRequest(cursor: "50.0"))

        await model.rowAppeared("i95")
        #expect(model.items.map(\.id) == (1 ... 130).map { "i\($0)" })
        #expect(!model.hasMore)
        #expect(model.countLabel == "130 items")
        #expect(service.pageRequests.count == 3)
        // At the end there is nothing left to ask for.
        await model.rowAppeared("i130")
        #expect(service.pageRequests.count == 3)
    }

    @Test
    func `one item is counted as one, and an empty list has no count`() async {
        let one = model(of: 1)
        await one.load()
        #expect(one.countLabel == "1 item")
        service.list = FakeItemList([])
        let none = InventoryListModel(service: service)
        await none.load()
        #expect(none.countLabel == nil)
    }

    @Test
    func `coming back to the list keeps what is loaded and reads again only its top and the rows on screen`() async {
        let model = await loaded(130)
        // She is looking at the second page.
        for id in ["i60", "i61", "i62", "i63"] {
            await model.rowAppeared(id)
        }
        let before = service.pageRequests.count
        change { list in
            list.change("i62") { $0.title = "Wool coat, shortened" }
            list.remove("i61")
            list.addFirst(Fixtures.summary(id: "new", sku: "AJ-131"))
        }

        await model.load()

        #expect(model.items.count == 130, "one gone, one new, nothing dropped")
        #expect(model.items.first?.id == "new")
        #expect(!model.items.contains { $0.id == "i61" })
        #expect(model.items.first { $0.id == "i62" }?.title == "Wool coat, shortened")
        #expect(model.items.map(\.id).suffix(68) == (63 ... 130).map { "i\($0)" })
        #expect(model.countLabel == "130 items")
        // Two reads: the top, with the total, and the page on screen. Never the third page.
        #expect(Set(service.pageRequests.dropFirst(before)) == [
            ItemPageRequest(until: "50.0", limit: 100, includesTotal: true),
            ItemPageRequest(cursor: "50.0", until: "100.0", limit: 100),
        ])
    }

    @Test
    func `a part she was not looking at is read again when she scrolls to it, once`() async {
        let model = await loaded(130)
        await model.rowAppeared("i10")
        change { $0.remove("i120") }
        await model.refresh()
        #expect(model.items.contains { $0.id == "i120" }, "not on screen, so not read yet")

        await model.rowAppeared("i110")
        #expect(!model.items.contains { $0.id == "i120" })
        let reads = readsAgain.count
        await model.rowAppeared("i111")
        await model.rowAppeared("i10")
        #expect(readsAgain.count == reads, "each part is read once per change")
    }

    @Test
    func `an item added among the rows on screen shows in its place`() async {
        let model = await loaded(130)
        await model.rowAppeared("i70")
        change { $0.add(Fixtures.summary(id: "new", sku: "AJ-131"), before: "i70") }
        await model.refresh()
        let ids = model.items.map(\.id)
        #expect(ids.firstIndex(of: "new").map { ids[$0 + 1] } == "i70")
        #expect(ids.count == 131)
        #expect(Set(ids).count == 131)
    }

    @Test
    func `an item that moved in the order shows once, where it is now`() async {
        let model = await loaded(130)
        // Only the first page is on screen; the item comes to it from the second.
        await model.rowAppeared("i20")
        change { $0.move("i70", before: "i20") }
        await model.refresh()
        var ids = model.items.map(\.id)
        #expect(ids.count(where: { $0 == "i70" }) == 1)
        #expect(ids.firstIndex(of: "i70").map { ids[$0 + 1] } == "i20")
        #expect(ids.count == 130)

        // The page it left is read again when she gets there, and the list is whole.
        await model.rowAppeared("i69")
        ids = model.items.map(\.id)
        #expect(ids == service.list?.ids)
    }

    @Test
    func `a part that grew past one page is read to its end, with nothing left out`() async {
        let model = await loaded(130)
        await model.rowAppeared("i5")
        // Two new items before each of the first thirty.
        change { list in
            for number in 1 ... 30 {
                list.add(Fixtures.summary(id: "a\(number)", sku: "AJ-\(200 + number)"), before: "i\(number)")
                list.add(Fixtures.summary(id: "b\(number)", sku: "AJ-\(300 + number)"), before: "i\(number)")
            }
        }
        await model.refresh()
        #expect(model.items.map(\.id) == service.list?.ids)
        #expect(model.items.count == 190)
        // The first page's stretch now holds 110 items: a read of 100 and one of the rest, each
        // to the same end.
        #expect(readsAgain == [
            ItemPageRequest(until: "50.0", limit: 100, includesTotal: true),
            ItemPageRequest(cursor: "40.0", until: "50.0", limit: 100),
        ])
        #expect(model.countLabel == "190 items")
    }

    @Test
    func `a list that ended and has more now goes on as she scrolls`() async {
        let model = await loaded(30)
        #expect(!model.hasMore)
        await model.rowAppeared("i5")
        change { list in
            for number in 31 ... 130 {
                list.addLast(Fixtures.summary(id: "i\(number)", sku: "AJ-\(number)"))
            }
        }
        await model.refresh()
        #expect(model.items.count == 100)
        #expect(model.hasMore)
        #expect(model.countLabel == "100 of 130 items")
        await model.rowAppeared("i95")
        #expect(model.items.map(\.id) == service.list?.ids)
        #expect(model.countLabel == "130 items")
    }

    @Test
    func `another search or filter starts the list from its first page`() async {
        let model = await loaded(130)
        await model.rowAppeared("i80")
        let before = service.pageRequests.count
        #expect(model.scroll.request == .init(number: 1, target: .top))
        model.query.search = "wool"
        await model.load()
        #expect(model.items.count == 50)
        #expect(
            model.scroll.request == .init(number: 2, target: .top),
            "a list that starts over is shown from its top",
        )
        #expect(Array(service.pageRequests.dropFirst(before)) == [ItemPageRequest(includesTotal: true)])
        #expect(service.queries.last?.search == "wool")
        // The same search again reads in place, and stays where she is.
        await model.load()
        #expect(model.scroll.request?.number == 2)
        #expect(service.pageRequests.last == ItemPageRequest(until: "50.0", limit: 100, includesTotal: true))
    }

    @Test
    func `with no connection the rows stay and say when they were read, until the server answers again`() async {
        let model = await loaded(130)
        #expect(model.savedCopy == nil)
        service.failure = .networkUnavailable
        await model.refresh()
        #expect(model.items.count == 130)
        #expect(model.phase == .loaded)
        #expect(model.savedCopy == SavedCopy(savedAt: Self.readAt))
        // Select needs the server.
        model.startSelecting()
        #expect(!model.isSelecting)

        await model.refresh()
        #expect(model.savedCopy == nil)
        #expect(model.items.count == 130)
    }

    @Test
    func `another failure keeps the rows and says nothing`() async {
        let model = await loaded(130)
        service.failure = APIFailure(
            statusCode: 500, code: "internal", message: "Listora had a problem.", retryable: true,
        )
        await model.refresh()
        #expect(model.items.count == 130)
        #expect(model.phase == .loaded)
        #expect(model.savedCopy == nil)
    }

    @Test
    func `signed out while the list is open, it empties and says so`() async {
        let model = await loaded(130)
        service.failure = APIFailure(
            statusCode: 401, code: "unauthenticated", message: "Sign in again.", retryable: false,
        )
        await model.refresh()
        #expect(model.phase == .signedOut)
        #expect(model.items.isEmpty)
        #expect(model.countLabel == nil)
    }

    @Test
    func `a chosen item that is gone is no longer chosen, and the others stay chosen`() async {
        let model = await loaded(60)
        await model.rowAppeared("i3")
        model.startSelecting(with: "i3")
        model.toggle("i4")
        change { $0.remove("i3") }
        await model.refresh()
        #expect(model.selection == ["i4"])
        #expect(model.selectedItems.map(\.id) == ["i4"])
    }

    @Test
    func `reading the list, however it is read, only reads: nothing she set up is changed`() async {
        let model = await loaded(130)
        await model.rowAppeared("i60")
        change { $0.remove("i61") }
        await model.load()
        await model.refresh()
        await model.rowAppeared("i120")
        model.query.filter = .ready
        await model.load()
        await model.loadClients()
        // Every call was a read of the list or of the clients: no item, code, client, price,
        // text, or listing was written, deleted, or made.
        #expect(service.calls.allSatisfy { $0.hasPrefix("items") || $0 == "clients" }, "\(service.calls)")
        #expect(service.replaced.isEmpty)
        #expect(service.deleted.isEmpty)
        #expect(service.requests.isEmpty)
        #expect(service.createdOn.isEmpty)
    }

    @Test
    func `a row that left the screen no longer has its part read again`() async {
        let model = await loaded(130)
        await model.rowAppeared("i60")
        model.rowDisappeared("i60")
        await model.refresh()
        #expect(readsAgain == [ItemPageRequest(until: "50.0", limit: 100, includesTotal: true)])
    }
}

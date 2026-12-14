import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// "Post all of Client 1's ready items to...": one client, one marketplace, through List all.
@MainActor
@Suite("Client posting preset")
struct ClientPostingModelTests {
    let copy = ListingCopyStore(directory: URL.temporaryDirectory.appending(path: "Posting-\(UUID().uuidString)"))
    let jane = ClientReference(id: "client-1", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "magenta")

    /// An item of Jane's as the list and the item screen show it, on the given marketplaces.
    func item(
        _ id: String,
        code: String,
        status: Schemas.KnownItemStatus = .ready,
        on marketplaces: [Schemas.KnownMarketplace] = [],
        drafts: [Schemas.KnownMarketplace] = [],
    ) -> Schemas.Item {
        var item = Fixtures.item(listings: marketplaces.map { listing($0, of: id, status: .active) }
            + drafts.map { listing($0, of: id, status: .draft) })
        item.id = id
        item.sku = "AJ-\(id)"
        item.status = .init(value1: status, value2: status.rawValue)
        item.ownership = .init(value1: .client, value2: "client")
        item.clientCode = code
        return item
    }

    func listing(
        _ marketplace: Schemas.KnownMarketplace,
        of itemID: String,
        status: Schemas.KnownListingStatus,
    ) -> Schemas.Listing {
        var listing = Fixtures.listing(
            status: status,
            label: status == .draft ? "Draft" : "Active",
            tone: status == .draft ? .neutral : .success,
            actions: status == .draft ? [.publish] : [.end],
        )
        listing.id = "\(itemID)-\(marketplace.rawValue)"
        listing.marketplace = Fixtures.marketplace(marketplace)
        return listing
    }

    /// The preset over a service that answers the ready items, then the listed ones.
    func model(
        _ service: FakeInventoryService,
        ready: [[Schemas.Item]],
        listed: [Schemas.Item] = [],
    ) -> ClientPostingModel {
        let all = ready.flatMap(\.self) + listed
        service.itemsByID = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
        service.pages = ready.enumerated().map { index, page in
            ItemPage(
                items: page.map { ItemSummary($0) },
                nextCursor: index < ready.count - 1 ? "ready-\(index + 1)" : nil,
            )
        } + [ItemPage(items: listed.map { ItemSummary($0) }, nextCursor: nil)]
        return ClientPostingModel(client: jane, service: service) { [copy] items in
            BulkActionModel(items: items, service: service, listingCopy: copy, timing: .fast)
        }
    }

    func site(_ model: ClientPostingModel, _ id: String) throws -> ClientPostingModel.Site {
        try #require(model.sites.first { $0.id == id })
    }

    @Test
    func `reads only the client's items for sale, every page, and counts what is not on each site yet`() async throws {
        let service = FakeInventoryService()
        service.connectionList = [
            Fixtures.connection(.ebay, mode: "api"),
            Fixtures.connection(.depop, mode: "automation"),
        ]
        let model = model(
            service,
            ready: [[item("a", code: "JR001"), item("b", code: "JR002")], [item("c", code: "JR003")]],
            listed: [item("d", code: "JR004", status: .listed, on: [.depop])],
        )
        await model.load()
        #expect(model.phase == .choosing)
        #expect(model.items.map(\.id) == ["a", "b", "c", "d"])

        // Asked for Jane's ready items (two pages), then her listed ones: never anyone else's,
        // and never a draft, a sold, or an archived item.
        let owner = InventoryOwner.client(jane)
        #expect(service.queries == [
            InventoryQuery(filter: .ready, owner: owner, sort: .clientCode),
            InventoryQuery(filter: .ready, owner: owner, sort: .clientCode),
            InventoryQuery(filter: .listed, owner: owner, sort: .clientCode),
        ])
        #expect(service.cursors == [nil, "ready-1", nil])

        // Depop has one of the four already; nothing is picked until she picks.
        let depop = try site(model, "depop")
        #expect(depop.toPost == 3)
        #expect(depop.alreadyThere == 1)
        #expect(depop.canPost)
        #expect(try site(model, "ebay").toPost == 4)
        #expect(try site(model, "poshmark").isAssisted, "no connection: she posts it from a task")
        #expect(model.chosen == nil)
        #expect(model.chosenSite == nil)
    }

    @Test
    func `posts every ready item of the client to the one site picked, and nothing else`() async throws {
        let service = FakeInventoryService()
        service.connectionList = [
            Fixtures.connection(.ebay, mode: "api"),
            Fixtures.connection(.depop, mode: "automation"),
        ]
        let model = model(
            service,
            ready: [[item("a", code: "JR001"), item("b", code: "JR002")]],
            listed: [
                item("c", code: "JR003", status: .listed, on: [.depop]),
                item("d", code: "JR004", status: .listed, on: [.ebay]),
            ],
        )
        await model.load()

        // One site at a time: picking another takes the first one's place.
        model.choose("ebay")
        model.choose("depop")
        #expect(model.chosen == "depop")
        #expect(model.itemsToPost(on: "depop").map(\.id) == ["a", "b", "d"])

        await model.start()
        let bulk = try #require(model.bulk)
        #expect(bulk.phase == .finished)
        #expect(bulk.items.map(\.id) == ["a", "b", "d"], "the item already on Depop is not part of the run")
        #expect(bulk.outcomes.map { "\($0.clientCode ?? "") \($0.marketplace ?? "") \($0.result)" } == [
            "JR001 depop started",
            "JR002 depop started",
            "JR004 depop started",
        ])
        // Only Depop drafts were made, only for those three items, each published once.
        #expect(service.createdOn == ["depop", "depop", "depop"])
        #expect(Set(service.createdFor) == ["a", "b", "d"])
        #expect(service.requests.count == 3)

        // Started once: a second tap does not run it again.
        await model.start()
        #expect(service.createdOn.count == 3)
    }

    @Test
    func `a draft left on the site is posted, and an item already there is not`() async throws {
        let service = FakeInventoryService()
        service.connectionList = [Fixtures.connection(.depop, mode: "automation")]
        let model = model(service, ready: [[item("a", code: "JR001", drafts: [.depop])]], listed: [
            item("b", code: "JR002", status: .listed, on: [.depop]),
        ])
        await model.load()
        let depop = try site(model, "depop")
        #expect(depop.toPost == 1)
        #expect(depop.alreadyThere == 1)
        model.choose("depop")
        await model.start()
        // The draft is brought up to date and published; no second draft is made.
        #expect(service.calls.filter { $0 == "replace" || $0 == "create" || $0 == "perform" } == ["replace", "perform"])
    }

    @Test
    func `a read-only account is refused: it can't be picked, and nothing is sent to it`() async throws {
        let service = FakeInventoryService()
        service.connectionList = [
            Fixtures.connection(.depop, mode: "automation", readOnly: true),
            Fixtures.connection(.ebay, mode: "api"),
        ]
        let model = model(service, ready: [[item("a", code: "JR001")]])
        await model.load()
        let depop = try site(model, "depop")
        #expect(!depop.isAvailable)
        #expect(!depop.canPost)
        #expect(depop.detail == "Your Depop account is read only, so Listora won't post there. "
            + "To post, turn off Read only for Depop in Link accounts.")
        model.choose("depop")
        #expect(model.chosen == nil)
        await model.start()
        #expect(model.bulk == nil)
        #expect(service.createdOn.isEmpty)

        // Made read only after she picked it: each item is skipped with the reason, none sent.
        model.choose("ebay")
        service.connectionList = [Fixtures.connection(.ebay, mode: "api", readOnly: true)]
        await model.start()
        let bulk = try #require(model.bulk)
        #expect(bulk.outcomes.map(\.result) == [.skipped])
        #expect(bulk.outcomes.first?.message.contains("read only") == true)
        #expect(service.createdOn.isEmpty)
        #expect(service.requests.isEmpty)
    }

    @Test
    func `an item given back to its client is not counted, and one given back since is skipped, not failed`(
    ) async throws {
        let service = FakeInventoryService()
        service.connectionList = [Fixtures.connection(.depop, mode: "automation")]
        var back = item("b", code: "JR002")
        back.returnedOn = "2026-06-01"
        let model = model(service, ready: [[item("a", code: "JR001"), back, item("c", code: "JR003")]])
        await model.load()
        #expect(model.items.map(\.id) == ["a", "c"])
        #expect(try site(model, "depop").toPost == 2)

        // Handed back between the count and the run: the fresh read says so, and it is skipped.
        var since = item("c", code: "JR003")
        since.returnedOn = "2026-06-02"
        service.itemsByID["c"] = since
        model.choose("depop")
        await model.start()
        let bulk = try #require(model.bulk)
        #expect(bulk.outcomes.map { "\($0.clientCode ?? "") \($0.result): \($0.message)" } == [
            "JR001 started: Listing on Depop started. It shows as listed once Depop confirms.",
            "JR003 skipped: Given back to its client, so it isn't listed.",
        ])
        #expect(bulk.failedOutcomes.isEmpty)
        #expect(service.createdFor == ["a"])
    }

    @Test
    func `a site with everything already there, or not connected, can't be picked`() async throws {
        let service = FakeInventoryService()
        // eBay lists only through a connection; without one there is nowhere to post.
        service.connectionList = [Fixtures.connection(.depop, mode: "automation")]
        let model = model(service, ready: [], listed: [item("a", code: "JR001", status: .listed, on: [.depop])])
        await model.load()
        #expect(try !site(model, "depop").canPost)
        #expect(try site(model, "depop").alreadyThere == 1)
        #expect(try !site(model, "ebay").isAvailable)
        model.choose("depop")
        model.choose("ebay")
        #expect(model.chosen == nil)
    }

    @Test
    func `a client with nothing for sale has nothing to post, and a failed read can be tried again`() async {
        let service = FakeInventoryService()
        let empty = model(service, ready: [])
        await empty.load()
        #expect(empty.phase == .choosing)
        #expect(empty.items.isEmpty)
        #expect(empty.sites.allSatisfy { !$0.canPost })

        let failing = model(service, ready: [[item("a", code: "JR001")]])
        service.failure = .networkUnavailable
        await failing.load()
        guard case .failed = failing.phase else {
            Issue.record("the failed read is not shown")
            return
        }
        service.pages = [
            ItemPage(items: [ItemSummary(item("a", code: "JR001"))], nextCursor: nil),
            ItemPage(items: [], nextCursor: nil),
        ]
        await failing.load()
        #expect(failing.phase == .choosing)
        #expect(failing.items.map(\.id) == ["a"])
    }
}

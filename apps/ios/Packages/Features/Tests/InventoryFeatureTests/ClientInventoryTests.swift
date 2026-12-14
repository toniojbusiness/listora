import Core
import DesignSystem
import Foundation
import ListoraAPI
import SwiftUI
import Testing
@testable import InventoryFeature

/// Whose items a list shows: the Inventory tab's owner filter, and a client page's items.
@MainActor
@Suite("Client inventory")
struct ClientInventoryTests {
    let jane = ClientReference(id: "client-1", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "magenta")
    let sam = ClientReference(id: "client-2", number: 2, name: "Sam Poe", codeLetters: "SP", colorName: "teal")

    func defaults() throws -> UserDefaults {
        try #require(UserDefaults(suiteName: "ClientInventoryTests-\(UUID().uuidString)"))
    }

    @Test
    func `the owner filter is sent to the server, shown as a filter, and cleared with the others`() async throws {
        let service = FakeInventoryService()
        service.clientList = [jane, sam]
        let model = try InventoryListModel(service: service, defaults: defaults())
        await model.load()
        #expect(model.clients.isEmpty, "read when the list appears, not with every page")
        await model.loadClients()
        // The menu offers the account's clients, by number.
        #expect(model.clients == [jane, sam])
        #expect(!model.hasMenuFilters)

        model.query.sort = .clientCode
        model.query.owner = .client(jane)
        #expect(model.isFiltered)
        #expect(model.hasMenuFilters)
        await model.load()
        #expect(service.queries.last?.owner == .client(jane))
        #expect(service.queries.last?.sort == .clientCode)

        model.clearFilters()
        #expect(model.query == InventoryQuery(sort: .clientCode), "the order is kept, the owner is not")
        #expect(!model.hasMenuFilters)
    }

    @Test
    func `each owner asks the server for its kind of item, and only one client by id`() {
        #expect(InventoryOwner.client(jane).ownership == .client)
        #expect(InventoryOwner.client(jane).clientID == "client-1")
        #expect(InventoryOwner.anyClient.ownership == .client)
        #expect(InventoryOwner.anyClient.clientID == nil)
        #expect(InventoryOwner.own.ownership == .own)
        #expect(InventoryOwner.unsorted.ownership == .unsorted)
        #expect(InventoryOwner.own.clientID == nil)
        // A client reads by number in the menu and on the chip, as in every list.
        #expect(InventoryOwner.client(jane).title == "Client 1")
        #expect(InventoryOwner.anyClient.title == "Clients' items")
        #expect(InventoryOwner.own.title == "My own")
        #expect(InventoryOwner.unsorted.title == "To sort")
    }

    @Test
    func `a filter on a client follows the client's changed details, and signed out nothing is asked`(
    ) async throws {
        let service = FakeInventoryService()
        service.clientList = [jane]
        let model = try InventoryListModel(service: service, defaults: defaults())
        model.query.owner = .client(jane)
        let recolored = ClientReference(id: jane.id, number: 1, name: "Jane Roe", codeLetters: "JRO", colorName: "teal")
        service.clientList = [recolored]
        await model.loadClients()
        #expect(model.query.owner == .client(recolored))
        #expect(model.clients == [recolored])

        // Signed out, nothing is asked of the server.
        let signedOut = try InventoryListModel(service: service, isSignedIn: { false }, defaults: defaults())
        await signedOut.loadClients()
        #expect(signedOut.clients.isEmpty)
    }

    @Test
    func `a client's page shows only its scope's items, in its order, and keeps the tab's order`() async throws {
        let defaults = try defaults()
        defaults.set(ItemSort.priceHigh.rawValue, forKey: ItemSort.storageKey)
        let service = FakeInventoryService()
        service.clientList = [jane, sam]

        let page = InventoryListModel(service: service, defaults: defaults, scope: .client(jane))
        #expect(page.query == InventoryQuery(owner: .client(jane), sort: .clientCode))
        await page.load()
        await page.loadClients()
        #expect(service.queries.last == InventoryQuery(owner: .client(jane), sort: .clientCode))
        #expect(page.clients.isEmpty, "a client's page has no client filter to fill")

        // Everyone's are lined up by client, then code; the seller's own newest first.
        #expect(InventoryListModel(service: service, defaults: defaults, scope: .everyone).query
            == InventoryQuery(sort: .client))
        #expect(InventoryListModel(service: service, defaults: defaults, scope: .own).query
            == InventoryQuery(owner: .own, sort: .addedNewest))
        #expect(InventoryListModel(service: service, defaults: defaults, scope: .unsorted).query
            == InventoryQuery(owner: .unsorted, sort: .addedNewest))

        // The Inventory tab's remembered order is its own: a page neither reads nor changes it.
        #expect(defaults.string(forKey: ItemSort.storageKey) == ItemSort.priceHigh.rawValue)
        #expect(InventoryListModel(service: service, defaults: defaults).query.sort == .priceHigh)
    }

    @Test
    func `every order has a name, and the two client orders read Client and Code`() {
        #expect(ItemSort.client.title == "Client")
        #expect(ItemSort.clientCode.title == "Code")
        let titles = ItemSort.allCases.map(\.title)
        #expect(titles.allSatisfy { !$0.isEmpty })
        #expect(Set(titles).count == titles.count)
    }

    @Test
    func `the layout of a client's page is the photo wall until the seller flips it, and is forgotten on reset`(
    ) throws {
        #expect(ClientInventoryLayout.standard == .wall)
        #expect(ClientInventoryLayout.wall.other == .list)
        #expect(ClientInventoryLayout.list.other == .wall)
        #expect(ClientInventoryLayout.wall.switchTitle == "Show as list")
        #expect(ClientInventoryLayout.list.switchTitle == "Show as photo wall")
        let defaults = try defaults()
        defaults.set(ClientInventoryLayout.list.rawValue, forKey: ClientInventoryLayout.storageKey)
        InventoryEnvironment.resetLocalData(defaults: defaults)
        #expect(defaults.string(forKey: ClientInventoryLayout.storageKey) == nil)
    }

    @Test
    func `a card opens the item sheet where one was handed over, and the item screen where none was`() {
        let copy = ListingCopyStore(directory: URL.temporaryDirectory.appending(path: "Sheet-\(UUID().uuidString)"))
        let environment = InventoryEnvironment(service: FakeInventoryService(), listingCopy: copy)
        // Nothing handed over: the section behaves as it did before the hooks.
        let offeredBefore = environment.clientItemSheet != nil
        let followsBefore = environment.clientItemsRevision != nil
        #expect(!offeredBefore)
        #expect(!followsBefore)
        #expect(ClientItemOpening(sheetIsOffered: offeredBefore) == .itemScreen)

        environment.clientItemSheet = { item in AnyView(Text(item.id)) }
        environment.clientItemsRevision = { 3 }
        let sheet = environment.clientItemSheet?(Fixtures.summary(id: "a", sku: "AJ-000001"))
        let revision = environment.clientItemsRevision?()
        #expect(ClientItemOpening(sheetIsOffered: sheet != nil) == .sheet)
        #expect(revision == 3)
    }
}

/// The bright tags on an item's photo card.
@Suite("Item card tags")
struct ItemCardTagsTests {
    let jane = ClientReference(id: "client-1", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "magenta")

    func summary(
        status: Schemas.KnownItemStatus = .listed,
        ownership: Schemas.KnownItemOwnership = .client,
        code: String? = "JR044",
        price: Int64? = 4800,
        color: String = "magenta",
        returnedOn: String? = nil,
    ) throws -> Schemas.ItemSummary {
        var summary = Fixtures.summary(id: "a", sku: "AJ-000001")
        summary.status = .init(value1: status, value2: status.rawValue)
        summary.ownership = .init(value1: ownership, value2: ownership.rawValue)
        summary.listPrice = price.map(Fixtures.usd)
        summary.returnedOn = returnedOn
        if ownership == .client {
            let object: [String: Any] = [
                "id": "client-1", "number": 1, "name": "Jane Roe", "codeLetters": "JR", "color": color,
            ]
            summary.client = try JSONDecoder().decode(
                Schemas.ItemClient.self,
                from: JSONSerialization.data(withJSONObject: object),
            )
            summary.clientCode = code
        }
        return summary
    }

    func words(_ tags: [CardTag]) -> [String] {
        tags.map(\.text)
    }

    @Test
    func `a client's item carries its code on the client's color, its price, and where it stands`() throws {
        let tags = try ItemCardTags.tags(for: summary(), in: .client(jane))
        #expect(words(tags) == ["JR044", "$48.00", "Listed"])
        #expect(tags[0].style == .client(.magenta))
        #expect(tags[1].style == .ink)
        #expect(tags[2].style == .plain)
    }

    @Test
    func `sold is the one success tag, and an item given back says the day it was returned`() throws {
        for status in [Schemas.KnownItemStatus.sold, .shipped, .soldPendingDelist] {
            let sold = try #require(ItemCardTags.tags(for: summary(status: status), in: .everyone).last)
            #expect(sold.text == "Sold")
            #expect(sold.style == .tone(.success))
        }
        let returned = Formatting.returned(on: "2026-06-01")
        // Whatever its status says: once its listing ends it reads `ready`, and it is not.
        for status in [Schemas.KnownItemStatus.ready, .listed, .draft, .archived] {
            let back = try ItemCardTags.tags(for: summary(status: status, returnedOn: "2026-06-01"), in: .everyone)
            #expect(words(back) == ["JR044", "$48.00", returned])
            #expect(back.last?.systemImage == "arrow.uturn.backward")
        }
    }

    @Test
    func `a returned item reads Returned and its day in every list, never Ready to list`() throws {
        let back = try summary(status: .ready, returnedOn: "2026-06-01")
        #expect(back.isReturned)
        #expect(back.standingLabel == Formatting.returned(on: "2026-06-01"))
        #expect(back.noListingsNote == nil, "it is not waiting to be listed")
        // Undone, it is back exactly as it was.
        let undone = try summary(status: .ready)
        #expect(!undone.isReturned)
        #expect(undone.standingLabel == "Ready to list")
        #expect(undone.noListingsNote == "Not listed anywhere yet")
        // One that sold all the same says so: the sale is what became of it.
        let sold = try summary(status: .sold, returnedOn: "2026-06-01")
        #expect(sold.standingLabel == "Sold")
    }

    @Test
    func `the day an item was returned reads as written, with the year when it is not this one`() throws {
        let english = Locale(identifier: "en_US")
        let june = try #require(ISO8601DateFormatter().date(from: "2026-06-20T12:00:00Z"))
        let nextYear = try #require(ISO8601DateFormatter().date(from: "2027-01-05T12:00:00Z"))
        #expect(Formatting.returned(on: "2026-06-01", now: june, locale: english) == "Returned Jun 1")
        #expect(Formatting.returned(on: "2026-06-01", now: nextYear, locale: english) == "Returned Jun 1, 2026")
        // A calendar day, not a moment: the first and last of a month stay where they are.
        #expect(Formatting.day("2026-12-31", now: june, locale: english) == "Dec 31")
        #expect(Formatting.day("2026-03-01", now: june, locale: english) == "Mar 1")
        // What is not a real day shows as sent.
        #expect(Formatting.day("2026-02-30", now: june, locale: english) == "2026-02-30")
        #expect(Formatting.day("soon", now: june, locale: english) == "soon")
    }

    @Test
    func `without a code the card names the client where clients are mixed, and says so on their own page`() throws {
        let item = try summary(code: nil, price: nil)
        let mixed = ItemCardTags.tags(for: item, in: .everyone)
        #expect(words(mixed) == ["Client 1", "Listed"])
        #expect(mixed[0].style == .client(.magenta))
        #expect(words(ItemCardTags.tags(for: item, in: .client(jane))) == ["No code yet", "Listed"])
    }

    @Test
    func `the seller's own and unsorted items say whose they are only where pages mix`() throws {
        let own = try summary(status: .ready, ownership: .own)
        #expect(words(ItemCardTags.tags(for: own, in: .everyone)) == ["My own", "$48.00", "Ready to list"])
        #expect(words(ItemCardTags.tags(for: own, in: .own)) == ["$48.00", "Ready to list"])
        let unsorted = try summary(status: .draft, ownership: .unsorted)
        #expect(words(ItemCardTags.tags(for: unsorted, in: .everyone)) == ["To sort", "$48.00", "Draft"])
        #expect(words(ItemCardTags.tags(for: unsorted, in: .unsorted)) == ["$48.00", "Draft"])
    }

    @Test
    func `a color this build does not know falls back to the client's suggested one`() throws {
        let tags = try ItemCardTags.tags(for: summary(color: "chartreuse"), in: .everyone)
        #expect(tags[0].style == .client(ClientColor.suggested(forClientNumber: 1)))
    }

    @Test
    func `another feature's facts follow Inventory's own, loud only when they need the seller`() throws {
        let item = try summary()
        #expect(item.cardFacts == ItemCardFacts(
            itemID: "a", pickupID: nil, pickedUpOn: nil, returnedOn: nil, isSold: false,
        ))
        let tags = ItemCardTags.tags(for: item, in: .client(jane), extra: [
            ItemCardTag("12 days left", systemImage: "clock", emphasis: .attention),
            ItemCardTag("Listed"),
        ])
        #expect(words(tags) == ["JR044", "$48.00", "Listed", "12 days left"], "the same words are one tag")
        #expect(tags[3].style == .tone(.actionNeeded))
        #expect(tags[3].systemImage == "clock")
    }

    @Test
    func `the photo keeps its shape on the card, and an item on a marketplace as a draft is not on it yet`() {
        var item = Fixtures.summary(id: "a", sku: "AJ-000001")
        #expect(item.coverAspectRatio == nil)
        #expect(!item.isOn("depop"))
        item.listings = [
            .init(
                listingId: "l1",
                marketplace: Fixtures.marketplace(.depop),
                mode: .init(value1: .automation, value2: "automation"),
                status: .init(value1: .draft, value2: "draft"),
                statusDisplay: Fixtures.display("Draft", .neutral),
            ),
            .init(
                listingId: "l2",
                marketplace: Fixtures.marketplace(.poshmark),
                mode: .init(value1: .automation, value2: "automation"),
                status: .init(value1: .ended, value2: "ended"),
                statusDisplay: Fixtures.display("Ended", .neutral),
            ),
        ]
        #expect(!item.isOn("depop"))
        #expect(item.isOn("poshmark"), "an ended listing is relisted, not listed again")
        #expect(!item.isOn("ebay"))
    }
}

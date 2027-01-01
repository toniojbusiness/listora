import Core
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// The text the List flow starts a shop's listing from. A listing that is filled now states the
/// item's measurements under its size line; a draft that already exists is hers and keeps its
/// text word for word, and filling a listing's text sends nothing.
@MainActor
struct SuggestedCopyTests {
    private static let description = "Great jeans.\n\n• Brand: Acme\n• Size: 32\n• Color: Indigo\n\nWorn twice."
    /// The same with the jeans' measurements, in a buyer's order, right under the size.
    private static let underTheSize = [
        "Great jeans.", "", "• Brand: Acme", "• Size: 32", "• Waist: 16\"", "• Inseam: 30\"", "• Color: Indigo",
        "", "Worn twice.",
    ].joined(separator: "\n")

    /// A pair of jeans with its measurements, saved inseam first.
    private static func jeans(listings: [Schemas.Listing] = []) -> Schemas.Item {
        var item = Fixtures.item(listings: listings)
        item.details.description = description
        item.details.category = "clothing/bottoms/jeans"
        item.details.measurements = [
            .init(name: "inseam", value: 30, unit: ._in),
            .init(name: "waist", value: 16, unit: ._in),
        ]
        return item
    }

    private static func store() -> ListingCopyStore {
        ListingCopyStore(directory: URL.temporaryDirectory.appending(path: "Suggested-\(UUID().uuidString)"))
    }

    @Test
    func `a new Depop, Poshmark, or Vinted listing states the measurements under its size; eBay's has none`() async {
        let service = FakeInventoryService()
        let item = Self.jeans()
        for marketplace in ["depop", "poshmark", "vinted"] {
            let copy = await SuggestedCopy.load(
                for: marketplace,
                item: item,
                service: service,
                listingCopy: Self.store(),
            )
            #expect(copy.description == Self.underTheSize, "\(marketplace)")
        }
        let ebay = await SuggestedCopy.load(for: "ebay", item: item, service: service, listingCopy: Self.store())
        #expect(ebay.description == Self.description)
        // Filling a listing's text reads; it sends nothing, and the item keeps its own words.
        #expect(service.calls.isEmpty)
        #expect(service.replaced.isEmpty)
        #expect(item.details.description == Self.description)
    }

    @Test
    func `a draft that already exists keeps its text word for word, its measurements where they were written`() async {
        // A draft filled before this change: the measurements end its details list.
        let drafted = [
            "Great jeans.", "", "• Brand: Acme", "• Size: 32", "• Color: Indigo", "• Waist: 16\"", "• Inseam: 30\"",
            "", "Worn twice.",
        ].joined(separator: "\n")
        var draft = Fixtures.listing(
            status: .draft,
            variant: .init(title: "Acme jeans", description: drafted, price: Fixtures.usd(3900)),
        )
        draft.marketplace = Fixtures.marketplace(.depop)
        let service = FakeInventoryService()
        let copy = await SuggestedCopy.load(
            for: "depop",
            item: Self.jeans(listings: [draft]),
            service: service,
            listingCopy: Self.store(),
        )
        #expect(copy.description == drafted)
        #expect(copy.title == "Acme jeans")
        #expect(copy.priceCents == 3900)
        #expect(service.calls.isEmpty)
        #expect(service.replaced.isEmpty)
    }

    @Test
    func `her own words for a listing stay as she typed them, the measurements under her size line`() async throws {
        let store = Self.store()
        let typed = "My favorite jeans, honestly.\n\n- Tagged size: 32\n- Indigo wash\n\nNo flaws."
        let hers = ListingCopy(title: "Mine", description: typed)
        try store.save(hers, marketplace: "poshmark", itemID: Fixtures.itemID)
        let copy = await SuggestedCopy.load(
            for: "poshmark",
            item: Self.jeans(),
            service: FakeInventoryService(),
            listingCopy: store,
        )
        #expect(copy.title == "Mine")
        #expect(copy.description == [
            "My favorite jeans, honestly.", "", "- Tagged size: 32", "- Waist: 16\"", "- Inseam: 30\"", "- Indigo wash",
            "", "No flaws.",
        ].joined(separator: "\n"))
        // What she saved is still what she typed.
        #expect(store.edits(itemID: Fixtures.itemID)["poshmark"]?.description == typed)
    }
}

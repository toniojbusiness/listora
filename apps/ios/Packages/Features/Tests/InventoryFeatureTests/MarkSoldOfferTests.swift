import ListoraAPI
import Testing
@testable import InventoryFeature

/// When the item screen offers "Mark as sold": for an item that is not sold, and for one that
/// reads Sold with no sale (a listing she marked as sold on its shop by hand), whose sale says
/// where it sold and for how much. Never for one that has its sale, or an archived one.
struct MarkSoldOfferTests {
    private static func item(
        _ status: Schemas.KnownItemStatus,
        sale: Schemas.ItemSaleSummary? = nil,
    ) -> Schemas.Item {
        var item = Fixtures.item()
        item.status = .init(value1: status, value2: status.rawValue)
        item.saleSummary = sale
        return item
    }

    private static let sale = Schemas.ItemSaleSummary(
        saleId: "sale-1",
        soldAt: Fixtures.date,
        salePrice: Fixtures.usd(4500),
    )

    @Test(arguments: [Schemas.KnownItemStatus.draft, .ready, .listed])
    func `an item that is not sold can be marked as sold`(status: Schemas.KnownItemStatus) {
        let item = Self.item(status)
        #expect(item.canBeMarkedSold)
        #expect(!item.isSoldWithNoSale)
    }

    @Test(arguments: [Schemas.KnownItemStatus.sold, .shipped, .soldPendingDelist])
    func `a sold item with no sale can have its sale recorded, and one with its sale cannot`(
        status: Schemas.KnownItemStatus,
    ) {
        let noSale = Self.item(status)
        #expect(noSale.isSoldWithNoSale)
        #expect(noSale.canBeMarkedSold)
        let withSale = Self.item(status, sale: Self.sale)
        #expect(!withSale.isSoldWithNoSale)
        #expect(!withSale.canBeMarkedSold)
    }

    @Test
    func `an archived item is never offered a sale`() {
        #expect(!Self.item(.archived).canBeMarkedSold)
        #expect(!Self.item(.archived).isSoldWithNoSale)
    }
}

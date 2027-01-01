import Core
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// What a sold item's card and row say: what it sold for and the day, as its sale says them;
/// with no sale recorded, its list price and "Sold".
struct SoldCardTests {
    private static let zone = TimeZone(identifier: "America/Chicago") ?? .gmt
    private static let english = Locale(identifier: "en_US")

    private static func date(_ text: String) throws -> Date {
        try #require(ISO8601DateFormatter().date(from: text))
    }

    private static func item(
        _ status: Schemas.KnownItemStatus,
        sale: Schemas.ItemSummarySale? = nil,
    ) -> Schemas.ItemSummary {
        var item = Fixtures.summary(id: "item-1", sku: "AJ-000184")
        item.status = .init(value1: status, value2: status.rawValue)
        item.listPrice = Fixtures.usd(4500)
        item.sale = sale
        return item
    }

    @Test
    func `a sold item shows what it sold for and the day it sold where she is`() throws {
        let now = try Self.date("2026-12-16T15:00:00Z")
        // 03:30 UTC on December 8 is still the evening of December 7 in Chicago.
        let sale = try Schemas.ItemSummarySale(soldAt: Self.date("2026-12-08T03:30:00Z"), salePrice: Fixtures.usd(3800))
        let sold = Self.item(.sold, sale: sale)
        #expect(sold.shownPrice == Fixtures.usd(3800))
        #expect(sold.soldLabel(now: now, locale: Self.english, timeZone: Self.zone) == "Sold Dec 7")
        let tags = ItemCardTags.tags(for: sold, in: .everyone)
        #expect(tags.contains { $0.text == "$38.00" })
        #expect(!tags.contains { $0.text == "$45.00" })
    }

    @Test
    func `a sold item with no sale shows its list price and Sold, and an item for sale its list price`() throws {
        let noSale = Self.item(.sold)
        #expect(noSale.shownPrice == Fixtures.usd(4500))
        #expect(noSale.soldLabel() == "Sold")
        #expect(noSale.standingLabel == "Sold")
        let sale = try Schemas.ItemSummarySale(soldAt: Self.date("2026-12-08T03:30:00Z"), salePrice: Fixtures.usd(3800))
        let listed = Self.item(.listed, sale: sale)
        #expect(listed.shownPrice == Fixtures.usd(4500))
        #expect(listed.standingLabel == "Listed")
    }

    @Test
    func `a sale in another year says the year`() throws {
        let now = try Self.date("2026-12-16T15:00:00Z")
        let sale = try Schemas.ItemSummarySale(soldAt: Self.date("2025-11-02T18:00:00Z"), salePrice: Fixtures.usd(1200))
        #expect(Self.item(.shipped, sale: sale).soldLabel(now: now, locale: Self.english, timeZone: Self.zone)
            == "Sold Nov 2, 2025")
    }
}

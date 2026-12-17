import Foundation
import Testing
@testable import ClientsFeature

/// What a sold item's card and row say on the clients' screens: what it sold for and the day, as
/// its sale says them; with no sale recorded, its list price and "Sold".
struct ClientItemSoldTests {
    @Test
    func `a sold item says what it sold for and the day, and one with no sale says only that it sold`() throws {
        var calendar = Calendar(identifier: .gregorian)
        let zone = try #require(TimeZone(identifier: "America/Chicago"))
        calendar.timeZone = zone
        let english = Locale(identifier: "en_US")
        let now = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 9)))
        // Sold at 03:30 UTC on December 8: still the evening of December 7 where she is.
        let soldAt = try #require(ISO8601DateFormatter().date(from: "2026-12-08T03:30:00Z"))
        let sale = ClientItem.Sale(priceCents: 3800, soldAt: soldAt)
        let sold = ClientItem(id: "a", status: "sold", priceCents: 4500, sale: sale)
        #expect(sold.priceText == "$38.00")
        #expect(sold.soldLabel(now: now, locale: english, timeZone: zone) == "Sold Dec 7")
        #expect(sold.statusLabel(now: now, locale: english, timeZone: zone) == "Sold Dec 7")
        let shipped = ClientItem(id: "b", status: "shipped", priceCents: 4500, sale: sale)
        #expect(shipped.statusLabel(now: now, locale: english, timeZone: zone) == "Shipped, sold Dec 7")
        let delisting = ClientItem(id: "c", status: "sold_pending_delist", priceCents: 4500, sale: sale)
        #expect(delisting
            .statusLabel(now: now, locale: english, timeZone: zone) == "Sold Dec 7, ending its other listings")
        // Another year than this one says the year.
        let lastYear = try #require(ISO8601DateFormatter().date(from: "2025-11-02T18:00:00Z"))
        let older = ClientItem(id: "d", status: "sold", sale: .init(priceCents: 1200, soldAt: lastYear))
        #expect(older.soldLabel(now: now, locale: english, timeZone: zone) == "Sold Nov 2, 2025")
        // Sold with no sale recorded: its list price, and "Sold" with no day.
        let noSale = ClientItem(id: "e", status: "sold", priceCents: 4500)
        #expect(noSale.priceText == "$45.00")
        #expect(noSale.soldLabel(now: now, locale: english, timeZone: zone) == "Sold")
        #expect(noSale.statusLabel(now: now, locale: english, timeZone: zone) == "Sold")
        // An item for sale never shows a sale's price or day, whatever it carries.
        let listed = ClientItem(id: "f", status: "listed", priceCents: 4500, sale: sale)
        #expect(listed.priceText == "$45.00")
        #expect(listed.soldLabel(now: now, locale: english, timeZone: zone) == nil)
        #expect(listed.statusLabel(now: now, locale: english, timeZone: zone) == "Listed")
    }
}

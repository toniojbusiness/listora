import Core
import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

/// How the sales screens name an item (docs/features/clients.md): by its title, then by its
/// client code, and never by its system code.
@MainActor
struct SaleNamingTests {
    private func sale() -> Schemas.Sale {
        let now = Date(timeIntervalSince1970: 1_792_900_000)
        let money = Schemas.Money(amountCents: 4000, currency: .usd)
        return .init(
            id: "sale-1",
            marketplace: .init(value1: .depop),
            items: [.init(itemId: "item-1", sku: "AJ-000001", title: "Levi's Trucker Denim Jacket", salePrice: money)],
            soldAt: now,
            salePrice: money,
            detectionSource: .init(value1: .manual),
            status: .init(value1: .detected),
            availableActions: [],
            isDoubleSale: false,
            delistRuns: [],
            doubleSales: [],
            createdAt: now,
            updatedAt: now,
        )
    }

    @Test
    func `a sale is named by its item's title, then its client code, never its system code`() {
        var sold = sale()
        #expect(sold.title == "Levi's Trucker Denim Jacket")
        sold.items[0].title = nil
        #expect(sold.title == "Untitled item")
        sold.items[0].clientCode = "JR044"
        #expect(sold.title == "JR044")
        sold.items.append(sold.items[0])
        #expect(sold.title == "JR044 + 1 more")
    }

    @Test
    func `a row calls a client's sale's profit what it is, the profit before the split`() {
        var sold = sale()
        #expect(sold.profitWord == "Profit")
        sold.feesEstimated = true
        #expect(sold.profitWord == "Est. profit")
        // A client's item: the profit is the whole sale's, not yet what the seller keeps.
        sold.items[0].clientCode = "JR044"
        #expect(sold.profitWord == "Est. before split")
        sold.feesEstimated = false
        #expect(sold.profitWord == "Before split")
    }
}

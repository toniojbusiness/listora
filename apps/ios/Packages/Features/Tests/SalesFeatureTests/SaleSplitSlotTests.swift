import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

/// The split's place on a sale's screen (docs/features/consignment.md): the sale knows when one
/// of its items is a client's, says that its profit is before the split, and asks the split's
/// section again whenever the sale changes.
@MainActor
struct SaleSplitSlotTests {
    private func sale(clientCode: String? = nil, feesEstimated: Bool = false) -> Schemas.Sale {
        let now = Date(timeIntervalSince1970: 1_792_900_000)
        let money = Schemas.Money(amountCents: 10000, currency: .usd)
        var sale = Schemas.Sale(
            id: "sale-1",
            marketplace: .init(value1: .poshmark),
            items: [.init(itemId: "item-1", sku: "AJ-000001", title: "Invented linen blazer", salePrice: money)],
            soldAt: now,
            salePrice: money,
            detectionSource: .init(value1: .manual),
            status: .init(value1: .confirmed),
            availableActions: [],
            isDoubleSale: false,
            delistRuns: [],
            doubleSales: [],
            createdAt: now,
            updatedAt: now,
        )
        sale.items[0].clientCode = clientCode
        sale.feesEstimated = feesEstimated
        return sale
    }

    @Test
    func `a sale has a client's item when one of its items carries a client code`() {
        #expect(!sale().hasClientItem)
        #expect(sale(clientCode: "JR001").hasClientItem)
        // A bundle of the seller's own item and a client's is still split.
        var bundle = sale()
        var theirs = bundle.items[0]
        theirs.itemId = "item-2"
        theirs.clientCode = "JR002"
        bundle.items.append(theirs)
        #expect(bundle.hasClientItem)
    }

    @Test
    func `the profit of a client's sale says it is before the split`() {
        #expect(MoneySection(sale: sale()).profitLabel == "Profit")
        #expect(MoneySection(sale: sale(feesEstimated: true)).profitLabel == "Profit (estimated)")
        let theirs = sale(clientCode: "JR001")
        #expect(MoneySection(sale: theirs, isSplitWithClient: true).profitLabel == "Profit before the split")
        #expect(
            MoneySection(sale: sale(clientCode: "JR001", feesEstimated: true), isSplitWithClient: true).profitLabel
                == "Profit before the split (estimated)",
        )
        // Without the split's section (an app without consignment money) the label stays plain.
        #expect(MoneySection(sale: theirs).profitLabel == "Profit")
    }

    @Test
    func `the split is asked for again when the sale's status or last change moves`() {
        let confirmed = sale(clientCode: "JR001")
        let request = SaleSplitRequest(sale: confirmed)
        #expect(request.saleID == "sale-1")
        #expect(request == SaleSplitRequest(sale: confirmed))

        var returned = confirmed
        returned.status = .init(value1: .returned)
        #expect(SaleSplitRequest(sale: returned) != request)

        var touched = confirmed
        touched.updatedAt = confirmed.updatedAt.addingTimeInterval(1)
        #expect(SaleSplitRequest(sale: touched) != request)
    }
}

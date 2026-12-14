import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

private func usd(_ cents: Int64) -> Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

/// What the server sends a seller with clients, in its own words (invented amounts).
private func keep(
    _ cents: Int64?,
    whole: Int64 = 44700,
    clients: Int64 = 18720,
    afterPayout: Int64? = nil,
    estimated: Bool = false,
    note: String? = nil,
) -> Schemas.SellerKeep {
    var parts: [Schemas.SellerKeepPart] = cents == nil ? [] : [
        .init(label: "Whole shop profit", amount: usd(whole)),
        .init(label: "Clients' share", amount: usd(-clients)),
    ]
    if let afterPayout {
        parts.append(.init(label: "Returns and changes after payout", amount: usd(afterPayout)))
    }
    return .init(label: "You keep", amount: cents.map(usd), parts: parts, estimated: estimated, note: note)
}

private func totals(
    netProfit: Int64? = 44700,
    feesUnknown: Int32 = 0,
    keep: Schemas.SellerKeep? = nil,
) -> Schemas.ReportTotals {
    .init(
        salesCount: 4,
        itemsSold: 5,
        revenue: usd(51000),
        shipping: usd(0),
        fees: feesUnknown == 0 ? usd(5100) : nil,
        feesUnknownCount: feesUnknown,
        costOfGoods: usd(1200),
        missingCostCount: 0,
        netProfit: netProfit.map(usd),
        keep: keep,
    )
}

/// The seller's own figure on the profit dashboard and in Reports: every word and number is the
/// server's, and a seller without clients is shown the whole profit as before.
struct KeepContentTests {
    @Test
    func `shows the server's figure and the parts that add up to it, an amount taken off signed`() {
        let content = KeepContent(keep(25980))
        #expect(content.label == "You keep")
        #expect(content.title == "You keep")
        #expect(content.amount == "$259.80")
        #expect(!content.isLoss)
        #expect(content.parts == [
            .init(id: 0, label: "Whole shop profit", amount: "$447.00"),
            .init(id: 1, label: "Clients' share", amount: "-$187.20"),
        ])
        #expect(content.note == nil)
    }

    @Test
    func `marks an estimate and passes on the server's sentence`() {
        let content = KeepContent(keep(
            -6300,
            whole: 4500,
            clients: -7200,
            afterPayout: -18000,
            estimated: true,
            note: "An estimate until every sale's fees are final.",
        ))
        #expect(content.title == "You keep (estimated)")
        #expect(content.amount == "-$63.00")
        #expect(content.isLoss)
        #expect(content.parts.map(\.amount) == ["$45.00", "$72.00", "-$180.00"])
        #expect(content.note == "An estimate until every sale's fees are final.")
    }

    @Test
    func `shows no number for a figure the server left out`() {
        let content = KeepContent(keep(nil, note: "Shown once every fee and cost is known"))
        #expect(content.amount == nil)
        #expect(content.parts.isEmpty)
        #expect(content.note == "Shown once every fee and cost is known")
        #expect(content.rowText(feesUnknown: true) == "You keep waits for final fees")
        #expect(content.rowText(feesUnknown: false) == "You keep waits for item costs")
    }

    @Test
    func `a report's row reads what she keeps of it, and the whole profit without clients`() {
        #expect(ReportNotes.rowProfit(totals(keep: keep(25980))) == "You keep $259.80")
        #expect(
            ReportNotes.rowProfit(totals(netProfit: nil, feesUnknown: 2, keep: keep(nil)))
                == "You keep waits for final fees",
        )
        #expect(ReportNotes.rowProfit(totals()) == "Profit $447.00")
        #expect(ReportNotes.rowProfit(totals(netProfit: nil, feesUnknown: 2)) == "Profit waits for final fees")
    }

    @Test
    func `the chart plots what she keeps under the server's name, and net profit without clients`() {
        let bucket = Schemas.ProfitBucket(
            start: "2026-11-10",
            revenue: usd(10000),
            netProfit: usd(9000),
            keep: usd(5400),
            itemsSold: 1,
        )
        let whole = Schemas.ProfitBucket(start: "2026-11-10", revenue: usd(10000), netProfit: usd(9000), itemsSold: 1)
        #expect(ProfitChartMetric.netProfit.amount(of: bucket) == usd(5400))
        #expect(ProfitChartMetric.netProfit.amount(of: whole) == usd(9000))
        #expect(ProfitChartMetric.revenue.amount(of: bucket) == usd(10000))

        let report = profitReport(keep: keep(25980))
        #expect(ProfitChartMetric.netProfit.title(for: report) == "You keep")
        #expect(ProfitChartMetric.revenue.title(for: report) == "Revenue")
        #expect(ProfitChartMetric.netProfit.title(for: profitReport(keep: nil)) == "Net profit")
    }
}

private func profitReport(keep: Schemas.SellerKeep?) -> ProfitReport {
    .init(
        period: .init(
            from: "2026-11-01",
            to: "2026-11-30",
            timeZone: "America/New_York",
            granularity: .init(value1: .day),
        ),
        summary: .init(
            revenue: usd(51000),
            fees: usd(5100),
            shipping: usd(0),
            costOfGoods: usd(1200),
            netProfit: usd(44700),
            salesCount: 4,
            itemsSold: 5,
            missingCostCount: 0,
            feesEstimated: false,
            keep: keep,
        ),
        series: [],
        marketplaces: [],
        brands: .init(best: [], worst: []),
        categories: .init(best: [], worst: []),
        deadStock: .init(
            over60Days: .init(itemCount: 0, cost: usd(0), missingCostCount: 0),
            over90Days: .init(itemCount: 0, cost: usd(0), missingCostCount: 0),
            oldest: [],
        ),
    )
}

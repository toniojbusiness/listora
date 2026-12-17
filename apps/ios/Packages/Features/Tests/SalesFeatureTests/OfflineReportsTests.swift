import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

private func usd(_ cents: Int64) -> Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

/// New York, weeks from Sunday, so the tests do not depend on the machine's settings.
private let calendar: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/New_York") ?? .gmt
    calendar.locale = Locale(identifier: "en_US")
    calendar.firstWeekday = 1
    return calendar
}()

/// Monday, December 14, 2026, noon in New York.
private let now = calendar.date(from: DateComponents(year: 2026, month: 12, day: 14, hour: 12)) ?? .distantPast

/// December 2026's profit, invented.
private let december = Schemas.ProfitReport(
    period: .init(
        from: "2026-12-01",
        to: "2026-12-31",
        timeZone: "America/New_York",
        granularity: .init(value1: .day),
    ),
    summary: .init(
        revenue: usd(10000),
        fees: usd(1000),
        shipping: usd(500),
        costOfGoods: usd(2000),
        netProfit: usd(6500),
        roiBasisPoints: 32500,
        salesCount: 3,
        itemsSold: 4,
        missingCostCount: 0,
        feesEstimated: false,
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

/// 2026's report, invented: one month and one marketplace with sales, and a mileage trip.
private let year2026: Schemas.YearReport = {
    let totals = Schemas.ReportTotals(
        salesCount: 2,
        itemsSold: 3,
        revenue: usd(10000),
        shipping: usd(500),
        fees: usd(1000),
        feesUnknownCount: 0,
        costOfGoods: usd(2000),
        missingCostCount: 0,
        netProfit: usd(6500),
    )
    return .init(
        year: 2026,
        timeZone: "America/New_York",
        total: totals,
        months: [.init(month: "2026-03", totals: totals)],
        marketplaces: [.init(marketplace: .init(value1: .depop), totals: totals)],
        expenses: .init(
            mileage: .init(
                miles: 31,
                trips: 1,
                rate: .init(year: 2026, tenthCentsPerMile: 725, setBySeller: false, irsTenthCentsPerMile: 725),
                deduction: usd(2248),
            ),
            spent: usd(0),
            categories: [],
            total: usd(2248),
        ),
    )
}()

/// The profit dashboard and Reports with no connection (docs/features/offline.md): a period or a
/// year read before shows from what was read last, with when it was saved; one never read says
/// Listora cannot be reached; and a change to the expenses is not sent.
@MainActor
struct OfflineReportsTests {
    private let server = OfflineServer()

    private func profit() -> ProfitModel {
        ProfitModel(service: APIProfitService(client: server.api.client), calendar: calendar, now: { now })
    }

    private func reports() -> ReportsModel {
        ReportsModel(service: APIReportsService(client: server.api.client), calendar: calendar, now: { now })
    }

    private func serve() {
        server.answer("/v1/profit", with: december)
        server.answer("/v1/reports/year", with: year2026)
        server.answer("/v1/expenses", with: Schemas.ExpenseList(year: 2026, expenses: [
            .init(id: "expense-1", incurredOn: "2026-03-14", category: "Mileage", miles: 31, createdAt: now),
        ]))
    }

    @Test
    func `the month's profit shows from the saved copy, and the server's again once it is back`() async throws {
        serve()
        let online = profit()
        await online.load()
        #expect(online.report?.summary.netProfit == usd(6500))
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = profit()
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.report?.summary.netProfit == usd(6500))
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a period never read with a connection has no copy, and says Listora cannot be reached`() async {
        serve()
        let model = profit()
        await model.load()
        server.cutConnection()

        await model.step(-1)

        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }

    @Test
    func `the year's report and its expenses show from the saved copy`() async throws {
        serve()
        let online = reports()
        await online.load()
        await online.loadExpenses()
        #expect(online.savedCopy == nil)
        #expect(online.expensesSavedCopy == nil)

        server.cutConnection()
        let offline = reports()
        await offline.load()
        await offline.loadExpenses()
        #expect(offline.phase == .loaded)
        #expect(offline.report?.total.netProfit == usd(6500))
        #expect(offline.expenses?.map(\.id) == ["expense-1"])
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))
        #expect(offline.expensesSavedCopy != nil)

        server.restoreConnection()
        await offline.load()
        await offline.loadExpenses()
        #expect(offline.savedCopy == nil)
        #expect(offline.expensesSavedCopy == nil)
    }

    @Test
    func `a change to the expenses with no connection is not sent, and says so`() async {
        serve()
        let model = reports()
        await model.load()
        await model.loadExpenses()
        server.cutConnection()

        let failure = await model.deleteExpense(id: "expense-1")

        #expect(failure == "Can't reach Listora. Check that you are online.")
        #expect(model.expenses?.map(\.id) == ["expense-1"])
    }
}

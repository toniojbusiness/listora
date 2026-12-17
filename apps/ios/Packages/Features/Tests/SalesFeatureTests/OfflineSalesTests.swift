import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

private let soldAt = Date(timeIntervalSince1970: 1_792_900_000)

private func usd(_ cents: Int64) -> Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

/// An invented sale of one item on Depop.
private func sale(id: String, code: String) -> Schemas.Sale {
    .init(
        id: id,
        marketplace: .init(value1: .depop),
        items: [.init(
            itemId: "item-\(id)",
            sku: "AJ-000001",
            clientCode: code,
            title: "Invented denim jacket",
            salePrice: usd(4000),
            profit: usd(2000),
        )],
        soldAt: soldAt,
        salePrice: usd(4000),
        fees: [.init(_type: .init(value1: .payment), amount: usd(177), source: .estimated)],
        feesEstimated: true,
        netProceeds: usd(3823),
        profit: usd(2000),
        roiBasisPoints: 16667,
        detectionSource: .init(value1: .manual),
        status: .init(value1: .detected),
        availableActions: [.init(value1: .markShipped)],
        isDoubleSale: false,
        delistRuns: [],
        doubleSales: [],
        createdAt: soldAt,
        updatedAt: soldAt,
    )
}

/// What sold, with no connection (docs/features/offline.md): the Sales tab and a sale's screen
/// show what they read last, with when it was saved.
@MainActor
struct OfflineSalesTests {
    private let server = OfflineServer()
    private let defaults: UserDefaults

    init() throws {
        defaults = try #require(UserDefaults(suiteName: "offline-sales-\(UUID().uuidString)"))
    }

    private var service: APISalesService {
        APISalesService(client: server.api.client)
    }

    private func serve() {
        let sales = [sale(id: "sale-1", code: "JR001"), sale(id: "sale-2", code: "JR002")]
        server.answer("/v1/sales", with: ["data": sales])
        server.answer("/v1/sales/sale-1", with: sales[0])
        server.answer("/v1/sales/summary", with: Schemas.SalesSummary(
            total: .init(salesCount: 2, itemsSold: 2, revenue: usd(8000)),
            marketplaces: [
                .init(marketplace: .init(value1: .depop), salesCount: 2, itemsSold: 2, revenue: usd(8000)),
            ],
            firstSoldAt: soldAt,
        ))
    }

    @Test
    func `the Sales tab shows what sold from the saved copy, and the server's again once it is back`() async throws {
        serve()
        let online = SalesListModel(service: service, defaults: defaults)
        await online.load()
        #expect(online.sales.map(\.id) == ["sale-1", "sale-2"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = SalesListModel(service: service, defaults: defaults)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.sales.map(\.id) == ["sale-1", "sale-2"])
        #expect(offline.sales.first?.items.first?.clientCode == "JR001")
        #expect(offline.summary?.total.salesCount == 2)
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a sale opened before shows from the saved copy; one never opened says it cannot be reached`() async {
        serve()
        let online = SaleDetailModel(saleID: "sale-1", service: service)
        await online.load()
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = SaleDetailModel(saleID: "sale-1", service: service)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.sale?.salePrice == usd(4000))
        #expect(offline.savedCopy != nil)

        let unseen = SaleDetailModel(saleID: "sale-2", service: service)
        await unseen.load()
        #expect(unseen.sale == nil)
        #expect(unseen.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }

    @Test
    func `a change with no connection is not sent, and says so`() async {
        serve()
        let model = SaleDetailModel(
            saleID: "sale-1",
            service: service,
            timing: SalesTiming(poll: .milliseconds(10), sendAttempts: 1, sendRetryDelay: .milliseconds(1)),
        )
        await model.load()
        server.cutConnection()

        await model.perform(.confirm)

        #expect(model.notice == "Can't reach Listora. Check that you are online.")
        // The sale is still shown, now from the saved copy.
        #expect(model.sale?.id == "sale-1")
        #expect(model.savedCopy != nil)
    }
}

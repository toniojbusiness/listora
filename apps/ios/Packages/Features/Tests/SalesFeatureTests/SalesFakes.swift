import APIClient
import Core
import Foundation
import ListoraAPI
@testable import SalesFeature

/// A scripted ``SalesService`` that records what it was asked.
final class FakeSalesService: SalesService, @unchecked Sendable {
    private let lock = NSLock()
    private var _sale: Components.Schemas.Sale
    private var _pages: [SalePage] = []
    private var _failures: [APIFailure] = []
    private var _recorded: [(NewSale, String)] = []
    private var _changes: [(SaleChange, String)] = []
    private var _relists: [[String: [String]]] = []
    private var _explanation: Components.Schemas.SaleExplanation?
    private var _endedPages: [Components.Schemas.ActivityPage] = []

    var endedPages: [Components.Schemas.ActivityPage] {
        get { locked { _endedPages } }
        set { locked { _endedPages = newValue } }
    }

    init(sale: Components.Schemas.Sale) {
        _sale = sale
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    var sale: Components.Schemas.Sale {
        get { locked { _sale } }
        set { locked { _sale = newValue } }
    }

    var pages: [SalePage] {
        get { locked { _pages } }
        set { locked { _pages = newValue } }
    }

    /// Thrown by the next calls that can fail, one each.
    var failures: [APIFailure] {
        get { locked { _failures } }
        set { locked { _failures = newValue } }
    }

    var recorded: [(NewSale, String)] {
        locked { _recorded }
    }

    var changes: [(SaleChange, String)] {
        locked { _changes }
    }

    var relists: [[String: [String]]] {
        locked { _relists }
    }

    private func fail() throws(APIFailure) {
        if let failure = locked({ _failures.isEmpty ? nil : _failures.removeFirst() }) {
            throw failure
        }
    }

    func sales(sort _: SaleSort, cursor _: String?) async throws(APIFailure) -> SalePage {
        try fail()
        return locked { _pages.isEmpty ? SalePage(sales: [], nextCursor: nil) : _pages.removeFirst() }
    }

    func sale(id _: String) async throws(APIFailure) -> Components.Schemas.Sale {
        try fail()
        return sale
    }

    /// What `explanation(saleID:)` answers; without one it fails (the screen works without it).
    var explanation: Components.Schemas.SaleExplanation? {
        get { locked { _explanation } }
        set { locked { _explanation = newValue } }
    }

    func endedListings(cursor _: String?) async throws(APIFailure) -> Components.Schemas.ActivityPage {
        locked { _endedPages.isEmpty ? .init(data: []) : _endedPages.removeFirst() }
    }

    func explanation(saleID _: String) async throws(APIFailure) -> Components.Schemas.SaleExplanation {
        guard let explanation else { throw .networkUnavailable }
        return explanation
    }

    func sellableItems(search _: String) async throws(APIFailure) -> [Components.Schemas.ItemSummary] {
        [itemSummary(id: "item-2", sku: "AJ-000002"), itemSummary(id: "item-1", sku: "AJ-000001")]
    }

    func record(_ sale: NewSale, idempotencyKey: String) async throws(APIFailure) -> Components.Schemas.Sale {
        locked { _recorded.append((sale, idempotencyKey)) }
        try fail()
        return self.sale
    }

    func change(saleID _: String, _ change: SaleChange, idempotencyKey: String) async throws(APIFailure)
        -> Components.Schemas.Sale
    {
        locked { _changes.append((change, idempotencyKey)) }
        try fail()
        return sale
    }

    func decideRelist(
        saleID _: String,
        choices: [String: [String]],
        idempotencyKey _: String,
    ) async throws(APIFailure) -> Components.Schemas.Sale {
        locked { _relists.append(choices) }
        try fail()
        return sale
    }
}

private let now = Date(timeIntervalSince1970: 1_792_900_000)

private func usd(_ cents: Int64) -> Components.Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

private func itemSummary(id: String, sku: String) -> Components.Schemas.ItemSummary {
    .init(
        id: id,
        sku: sku,
        status: .init(value1: .ready),
        title: "Coach bag",
        listPrice: usd(6000),
        listings: [],
        createdAt: now,
        updatedAt: now,
    )
}

func saleFixture(
    status: Components.Schemas.KnownSaleStatus = .detected,
    actions: [Components.Schemas.KnownSaleAction] = [.confirm, .markShipped, .cancel],
    relist: Components.Schemas.SaleRelist? = nil,
    runStatus: Components.Schemas.DelistRunStatus? = nil,
) -> Components.Schemas.Sale {
    .init(
        id: "sale-1",
        marketplace: .init(value1: .depop),
        items: [.init(
            itemId: "item-1",
            sku: "AJ-000001",
            title: "Levi's Trucker Denim Jacket",
            salePrice: usd(4000),
            profit: usd(2000),
            relist: relist,
        )],
        soldAt: now,
        salePrice: usd(4000),
        fees: [.init(_type: .init(value1: .payment), amount: usd(177), source: .estimated)],
        feesEstimated: true,
        netProceeds: usd(3823),
        profit: usd(2000),
        roiBasisPoints: 16667,
        detectionSource: .init(value1: .manual),
        status: .init(value1: status),
        availableActions: actions.map { .init(value1: $0) },
        isDoubleSale: false,
        delistRuns: runStatus.map { status in
            [.init(
                id: "run-1",
                saleId: "sale-1",
                itemId: "item-1",
                soldOn: .init(value1: .depop),
                status: status,
                statusDisplay: .init(tone: .init(value1: .inProgress), label: "Delisting on eBay..."),
                results: [],
                escalated: false,
                startedAt: now,
            )]
        } ?? [],
        doubleSales: [],
        createdAt: now,
        updatedAt: now,
    )
}

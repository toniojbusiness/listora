import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

private let now = Date(timeIntervalSince1970: 1_792_900_000)

private func usd(_ cents: Int64) -> Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

private func option(_ listingID: String, _ marketplace: Schemas.KnownMarketplace, canRelist: Bool)
    -> Schemas.RelistOption
{
    .init(
        listingId: listingID,
        marketplace: .init(value1: marketplace),
        mode: .init(value1: canRelist ? .api : .assisted),
        statusDisplay: .init(tone: .init(value1: .success), label: "Delisted (confirmed by eBay)"),
        canRelist: canRelist,
    )
}

private let request = MarkSoldRequest(
    itemID: "item-1",
    sku: "AJ-000001",
    title: "Levi's Trucker Denim Jacket",
    listPriceCents: 4500,
    listedOn: ["ebay"],
)

private let fast = SalesTiming(poll: .milliseconds(5), sendAttempts: 3, sendRetryDelay: .milliseconds(1))

@MainActor
@Suite("Sales models")
struct SalesModelsTests {
    @Test
    func `a sale says how Listora found it, and works without it`() async {
        let service = FakeSalesService(sale: saleFixture())
        let model = SaleDetailModel(saleID: "sale-1", service: service, timing: fast)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.explanation == nil)
        service.explanation = saleExplanation()
        await model.load()
        #expect(model.explanation?.detection == "Listora found it on Mercari.")
    }

    @Test
    func `mark sold starts from the item and offers where it is listed first`() {
        let model = MarkSoldModel(
            request: request,
            service: FakeSalesService(sale: saleFixture()),
            timing: fast,
            now: now,
        )
        #expect(model.marketplace == .ebay)
        #expect(model.marketplaces.first == .ebay)
        #expect(model.marketplaces.count == 5)
        #expect(model.lines.map(\.priceCents) == [4500])
        #expect(model.missing == nil)

        model.lines[0].priceCents = nil
        #expect(model.missing == "Enter what each item sold for.")
        model.lines[0].priceCents = 4000
        model.shippingCents = nil
        #expect(model.missing == "Enter the shipping the buyer paid, or $0.")
    }

    @Test
    func `an item listed in several places asks where it sold`() {
        let several = MarkSoldRequest(
            itemID: "item-1", sku: "AJ-000001", title: nil, listPriceCents: nil, listedOn: ["ebay", "poshmark"],
        )
        let model = MarkSoldModel(
            request: several,
            service: FakeSalesService(sale: saleFixture()),
            timing: fast,
            now: now,
        )
        #expect(model.marketplace == nil)
        #expect(model.missing == "Choose where it sold.")
        #expect(model.marketplaces.prefix(2) == [.ebay, .poshmark])
    }

    @Test
    func `records a bundle once, sending again with the same key when the answer was lost`() async {
        let service = FakeSalesService(sale: saleFixture())
        service.failures = [.networkUnavailable]
        let model = MarkSoldModel(request: request, service: service, timing: fast, now: now)
        model.marketplace = .depop
        model.lines[0].priceCents = 4000
        await model.search("coach")
        #expect(model.candidates.map(\.id) == ["item-2"])
        model.add(model.candidates[0])
        model.orderNumber = "  P-123  "

        let recorded = await model.save()
        #expect(recorded?.id == "sale-1")
        #expect(service.recorded.count == 2)
        #expect(service.recorded[0].1 == service.recorded[1].1)
        let sent = service.recorded[1].0
        #expect(sent.marketplace == .depop)
        #expect(sent.lines == [.init(itemID: "item-1", priceCents: 4000), .init(itemID: "item-2", priceCents: 6000)])
        #expect(sent.orderNumber == "P-123")
        #expect(sent.shippingChargedCents == 0)
    }

    @Test
    func `shows a refused sale, and a changed form is sent as a new request`() async {
        let service = FakeSalesService(sale: saleFixture())
        service.failures = [APIFailure(
            statusCode: 409,
            code: "already_exists",
            message: "This order is already recorded in Listora.",
            retryable: false,
        )]
        let model = MarkSoldModel(request: request, service: service, timing: fast, now: now)
        #expect(await model.save() == nil)
        #expect(model.failure == "This order is already recorded in Listora.")
        model.orderNumber = "P-124"
        model.changed()
        #expect(model.failure == nil)
        #expect(await model.save() != nil)
        #expect(service.recorded[0].1 != service.recorded[1].1)
        // The item the sale started from stays in it.
        model.remove(itemID: "item-1")
        #expect(model.lines.map(\.itemID) == ["item-1"])
    }

    @Test
    func `a sale's steps go to the server, which decides the new status`() async {
        let service = FakeSalesService(sale: saleFixture(
            status: .confirmed,
            actions: [.markShipped, .cancel, .recordReturn],
        ))
        let model = SaleDetailModel(saleID: "sale-1", service: service, timing: fast)
        await model.load()
        #expect(model.sale?.knownActions == [.markShipped, .cancel, .recordReturn])
        service.sale = saleFixture(status: .shipped, actions: [.recordReturn])
        await model.perform(.markShipped(labelCostCents: 650))
        #expect(service.changes.map(\.0) == [.markShipped(labelCostCents: 650)])
        #expect(model.sale?.status.value1 == .shipped)
        #expect(model.notice == nil)

        service.failures = [APIFailure(
            statusCode: 409,
            code: "invalid_state_transition",
            message: "Only a new sale can be confirmed.",
            retryable: false,
        )]
        await model.perform(.confirm)
        #expect(model.notice == "Only a new sale can be confirmed.")
    }

    @Test
    func `after a cancel, relists only the listings the seller chose, or none`() async {
        let pending = Schemas.SaleRelist(
            decision: .init(value1: .pending),
            options: [
                option("listing-ebay", .ebay, canRelist: true),
                option("listing-posh", .poshmark, canRelist: false),
            ],
        )
        let service = FakeSalesService(sale: saleFixture(status: .canceled, actions: [], relist: pending))
        let model = SaleDetailModel(saleID: "sale-1", service: service, timing: fast)
        await model.load()
        #expect(model.sale?.pendingRelists.map(\.itemId) == ["item-1"])
        #expect(service.relists.isEmpty)

        model.toggle(listingID: "listing-ebay", of: "item-1")
        model.toggle(listingID: "listing-ebay", of: "item-1")
        model.toggle(listingID: "listing-ebay", of: "item-1")
        await model.answerRelist()
        #expect(service.relists == [["item-1": ["listing-ebay"]]])

        await model.declineRelist()
        #expect(service.relists.last == ["item-1": []])
    }

    @Test
    func `keeps reading a sale while its delists run`() async {
        let service = FakeSalesService(sale: saleFixture(runStatus: .inProgress))
        let model = SaleDetailModel(saleID: "sale-1", service: service, timing: fast)
        await model.load()
        #expect(model.isWorking)
        service.sale = saleFixture(runStatus: .completed)
        let following = Task { await model.followChanges() }
        for _ in 0 ..< 100 where model.isWorking {
            try? await Task.sleep(for: .milliseconds(5))
        }
        following.cancel()
        #expect(!model.isWorking)
    }

    @Test
    func `the sales list pages on, and stays quiet signed out`() async {
        let service = FakeSalesService(sale: saleFixture())
        service.pages = [
            SalePage(sales: [saleFixture()], nextCursor: "c1"),
            SalePage(sales: [saleFixture(status: .shipped)], nextCursor: nil),
        ]
        let list = SalesListModel(service: service)
        await list.load()
        #expect(list.phase == .loaded)
        #expect(list.hasMore)
        await list.loadMore()
        // The same sale on the next page (it moved) is not shown twice.
        #expect(list.sales.count == 1)
        #expect(!list.hasMore)

        let signedOut = SalesListModel(service: service) { false }
        await signedOut.load()
        #expect(signedOut.phase == .signedOut)
    }

    @Test
    func `a sale that arrives while the app is open is the one to celebrate, not the ones already there`() async {
        var newer = saleFixture()
        newer.id = "sale-2"
        let service = FakeSalesService(sale: saleFixture())
        service.pages = [
            SalePage(sales: [saleFixture()], nextCursor: nil),
            SalePage(sales: [saleFixture()], nextCursor: nil),
            SalePage(sales: [newer, saleFixture()], nextCursor: nil),
        ]
        let list = SalesListModel(service: service)
        await list.load()
        #expect(list.newSaleID == nil, "the first load celebrates nothing")
        await list.load()
        #expect(list.newSaleID == nil, "nothing new")
        await list.load()
        #expect(list.newSaleID == "sale-2")
    }

    @Test
    func `formats ROI with its sign`() {
        #expect(SaleFormatting.roi(basisPoints: 16667) == "+166.7%")
        #expect(SaleFormatting.roi(basisPoints: -9333) == "-93.3%")
        #expect(SaleFormatting.roi(basisPoints: 0) == "0%")
    }
}

import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

private typealias Schemas = Components.Schemas

/// The order's one-tap steps on the sale's screen, and the listings a sale ended elsewhere.
@MainActor
struct OrderStepsTests {
    @Test func `one tap packs or ships an order, and Undo is offered right after`() async {
        let service = FakeSalesService(sale: saleFixture(status: .detected))
        let model = SaleDetailModel(
            saleID: "sale-1",
            service: service,
            timing: .init(poll: .zero, sendAttempts: 1, sendRetryDelay: .zero),
        )
        await model.load()
        await model.take(.pack)
        await model.take(.ship)
        #expect(service.changes.map(\.0) == [.order(.pack), .order(.ship)])
        #expect(model.toast?.action?.title == "Undo")
        // An undo says so, and offers nothing to take back.
        await model.take(.undoShip)
        #expect(service.changes.last?.0 == .order(.undoShip))
        #expect(model.toast?.message.hasPrefix("Not shipped after all") == true)
        #expect(model.toast?.action == nil)
    }

    @Test func `the ended listings load a page at a time, each once`() async {
        let service = FakeSalesService(sale: saleFixture(status: .detected))
        let entry = { (id: String) in
            Schemas.ActivityEntry(
                id: id, at: Date(), kind: .init(value1: .delist), source: .init(value1: .listora),
                outcome: .init(value1: .succeeded), title: "Ended on Depop",
            )
        }
        service.endedPages = [
            .init(data: [entry("a"), entry("b")], nextCursor: "next"),
            .init(data: [entry("b"), entry("c")]),
        ]
        let model = EndedListingsModel(service: service)
        await model.load()
        #expect(model.hasMore)
        await model.loadMore()
        #expect(model.entries.map(\.id) == ["a", "b", "c"])
        #expect(!model.hasMore)
    }
}

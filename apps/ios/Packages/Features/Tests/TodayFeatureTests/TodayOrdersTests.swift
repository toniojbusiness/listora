import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import TodayFeature

/// The sold orders and the marketplace issues on Today (docs/features/today.md, "Sold items"): what
/// a row shows, one tap a step with its undo, and issues apart from the orders.
@MainActor
struct TodayOrdersTests {
    private let now = Date(timeIntervalSince1970: 1_797_000_000)
    private let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

    private func fulfillment(_ stage: String) -> [String: Any] {
        [
            "stage": stage,
            "statusDisplay": ["tone": "neutral", "label": stage == "to_pack" ? "To pack" : "Packed just now"],
            "canPack": stage == "to_pack",
            "canShip": stage != "completed",
            "canUndoPack": stage == "to_ship",
            "canUndoShip": stage == "completed",
        ]
    }

    private func order(_ id: String, stage: String = "to_pack", items: [[String: Any]]? = nil) -> [String: Any] {
        [
            "saleId": id,
            "marketplace": "depop",
            "soldAt": "2026-12-08T18:00:00Z",
            "shipBy": "2026-12-20T18:00:00Z",
            "salePrice": usd(4500),
            "items": items ?? [[
                "id": "item-\(id)", "sku": "AJ-000001", "clientCode": "JR044", "title": "Denim jacket",
                "sizeLabel": "M", "location": ["code": "B-12"],
            ]],
            "fulfillment": fulfillment(stage),
        ]
    }

    private let issue: [String: Any] = [
        "id": "issue:op-1",
        "item": ["id": "item-9", "sku": "AJ-000009", "title": "Wool coat"],
        "listingId": "listing-9",
        "marketplace": "poshmark",
        "title": "Still for sale on Poshmark",
        "detail": "It sold on Depop, but Listora couldn't end its Poshmark listing.",
        "statusDisplay": ["tone": "failed", "label": "Couldn't end the listing. Tap Retry."],
        "action": "retry",
        "operationId": "op-1",
    ]

    private func day(
        toPack: [[String: Any]] = [],
        toShip: [[String: Any]] = [],
        completed: [[String: Any]] = [],
        issues: [[String: Any]] = [],
        cards: [[String: Any]] = [],
    ) throws -> Today {
        let quiet = period(sales: 0, total: 0, profit: 0)
        return try decode(Today.self, [
            "generatedAt": "2026-12-10T12:00:00Z",
            "cards": cards,
            "money": ["thisWeek": quiet, "lastWeek": quiet],
            "orders": ["toPack": toPack, "toShip": toShip, "completed": completed],
            "issues": issues,
        ])
    }

    @Test
    func `a row shows what it is, where to find it, where and when it sold, and its steps`() throws {
        let sent = try decode(Components.Schemas.TodayOrder.self, order("sale-1"))
        let content = TodayOrderContent(sent, now: now, calendar: utc)
        #expect(content.title == "Denim jacket\u{a0}·\u{a0}M")
        #expect(content.findIt == ["JR044 · Bin B-12"])
        #expect(content.sold == "Depop · Sold Dec 8 · $45")
        #expect(content.status.label == "To pack")
        #expect(content.shipBy?.text == "Ship by Sun, Dec 20")
        #expect(content.steps == [.pack, .ship])
    }

    @Test
    func `a bundle is one row that names each of its items`() throws {
        let sent = try decode(Components.Schemas.TodayOrder.self, order("sale-1", items: [
            ["id": "a", "sku": "AJ-000001", "title": "Denim jacket", "sizeLabel": "M"],
            ["id": "b", "sku": "AJ-000002", "clientCode": "JR045", "title": "Skirt", "location": ["code": "A-1"]],
        ]))
        let content = TodayOrderContent(sent, now: now, calendar: utc)
        #expect(content.title == "Denim jacket + 1 more")
        #expect(content.findIt == ["AJ-000001 · Denim jacket · M", "JR045 · Bin A-1 · Skirt"])
    }

    @Test
    func `one tap takes a step and offers its undo, and the order moves with the next read`() async throws {
        let service = try FakeTodayService(todays: [
            .success(day(toPack: [order("sale-1")])),
            .success(day(toShip: [order("sale-1", stage: "to_ship")])),
        ])
        let model = TodayModel(service: service)
        await model.load()
        #expect(model.needed == 1)
        await model.take(.pack, saleID: "sale-1", name: "Denim jacket")
        #expect(service.taps.map(\.what) == ["pack sale-1"])
        #expect(model.orders?.toPack.isEmpty == true)
        #expect(model.orders?.toShip.map(\.steps) == [[.ship, .undoPack]])
        #expect(model.toast?.message == "Packed: Denim jacket")
        #expect(model.toast?.action?.title == "Undo")
        #expect(model.running == nil)
    }

    @Test
    func `a tap whose answer was lost is sent again with the same key, and a refusal is said`() async throws {
        let loaded = try day(toPack: [order("sale-1")])
        let service = FakeTodayService(todays: [.success(loaded), .success(loaded), .success(loaded)])
        let model = TodayModel(service: service, resendDelay: .zero)
        await model.load()
        service.tapFailures = [.networkUnavailable]
        await model.take(.ship, saleID: "sale-1", name: "Denim jacket")
        #expect(service.taps.count == 2)
        #expect(Set(service.taps.map(\.key)).count == 1)

        service.tapFailures = [
            APIFailure(statusCode: 409, code: "invalid_state_transition", message: "It shipped.", retryable: false),
        ]
        await model.take(.pack, saleID: "sale-1", name: "Denim jacket")
        #expect(service.taps.count == 3)
        #expect(model.toast?.message == "Denim jacket: It shipped.")
        #expect(model.toast?.action == nil)
    }

    @Test
    func `issues are apart from the orders, are tried again, and no card repeats either`() async throws {
        let cards: [[String: Any]] = ["ship", "delist", "reconnect"].map { kind in
            [
                "id": kind, "kind": kind, "urgency": "high", "title": kind,
                "action": ["label": "Open", "destination": "marketplaces"],
            ]
        }
        let service = try FakeTodayService(todays: [
            .success(day(toPack: [order("sale-1")], issues: [issue], cards: cards)),
            .success(day(toPack: [order("sale-1")])),
        ])
        let model = TodayModel(service: service)
        await model.load()
        #expect(model.cards.map(\.id) == ["reconnect"])
        #expect(model.needed == 3)
        let shown = try #require(model.issues.first)
        #expect(shown.title == "Wool coat: Still for sale on Poshmark")
        #expect(shown.action == .retry(operationID: "op-1"))
        await model.retry(shown, operationID: "op-1")
        #expect(service.taps.map(\.what) == ["retry op-1"])
        #expect(model.issues.isEmpty)
    }

    @Test
    func `only shipped orders leave the seller caught up`() async throws {
        let service = try FakeTodayService(todays: [.success(day(completed: [order("sale-1", stage: "completed")]))])
        let model = TodayModel(service: service)
        await model.load()
        #expect(model.isCaughtUp)
        #expect(model.orders?.completed.first?.steps == [.undoShip])
        #expect(model.orders?.completed.first?.shipBy == nil)
    }
}

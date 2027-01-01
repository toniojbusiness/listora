import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import TodayFeature

/// Today with no connection (docs/features/offline.md): the day shows from what was read last,
/// with when it was saved.
@MainActor
struct OfflineTodayTests {
    private let server = OfflineServer()

    private func model() -> TodayModel {
        TodayModel(service: APITodayService(client: server.api.client), timeZone: { .gmt })
    }

    private func serve() throws {
        try server.answer("/v1/today", with: today(
            cards: [card(id: "ship:1", kind: "ship", urgency: "urgent", title: "Ship the wool coat", extra: [
                "item": ["id": "item-1", "sku": "AJ-000001"],
                "shipment": ["saleId": "sale-1", "marketplace": "depop", "soldAt": "2026-10-24T09:00:00Z"],
            ])],
            thisWeek: period(sales: 2, total: 8000, profit: 4000),
        ))
        server.answer("/v1/today/settings", json: #"{"enabled":true,"time":"08:00","timeZone":"GMT"}"#)
    }

    @Test
    func `the day shows from the saved copy, and the server's again once it is back`() async throws {
        try serve()
        let online = model()
        await online.load()
        #expect(online.cards.map(\.title) == ["Ship the wool coat"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = model()
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.cards.map(\.title) == ["Ship the wool coat"])
        #expect(offline.money?.hasSales == true)
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a saved copy does not spend the launch's time zone check, which the server's answer then makes`(
    ) async throws {
        try serve()
        await model().load()
        server.cutConnection()
        let offline = model()
        await offline.load()
        #expect(offline.savedCopy != nil)

        server.restoreConnection()
        let before = server.requests.count { $0 == "/v1/today/settings" }
        await offline.load()
        #expect(server.requests.count { $0 == "/v1/today/settings" } == before + 1)
    }

    @Test
    func `with no connection and nothing saved Today says it cannot be reached, as before`() async throws {
        try serve()
        server.cutConnection()
        let model = model()

        await model.load()

        #expect(model.savedCopy == nil)
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }
}

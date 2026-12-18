import APIClient
import Core
import Foundation
import Testing
@testable import ConsignmentFeature

/// The money screens with no connection (docs/features/offline.md): what was read last is shown
/// with when it was saved, and nothing that needs the server is offered.
@MainActor
struct OfflineMoneyTests {
    private let server = OfflineServer()
    private let fake = FakeConsignmentService()
    private let zone = newYork.identifier

    private var service: APIConsignmentService {
        APIConsignmentService(client: server.api.client)
    }

    /// The server answers as the fake would: one November statement of Jane's, open and payable.
    private func serve(month: String = "2026-12") async throws {
        let statement = try await fake.statement(clientID: jane.id, month: "2026-11", timeZone: zone)
        server.answer("/v1/consignment/clients/\(jane.id)/statements", with: ["data": [summary(of: statement)]])
        server.answer("/v1/consignment/clients/\(jane.id)/statements/2026-11", with: statement)
        try await server.answer("/v1/consignment/payday", with: fake.payday(month: month, timeZone: zone))
        try await server.answer("/v1/consignment/take-home", with: fake.takeHome(month: month, timeZone: zone))
        try await server.answer("/v1/consignment/supplies", with: fake.supplies(month: month))
        try await server.answer(
            "/v1/consignment/sales/sale-1/split",
            with: fake.saleSplit(saleID: "sale-1", timeZone: zone),
        )
    }

    @Test
    func `a client's statements show the saved copy with no connection, and the server's again once it is back`(
    ) async throws {
        try await serve()
        let online = ClientStatementsModel(clientID: jane.id, service: service, timeZone: zone)
        await online.load()
        #expect(online.statements?.map(\.month) == ["2026-11"])
        #expect(online.savedCopy == nil)

        // A screen opened with no connection: the same statements, and when they were saved.
        server.cutConnection()
        let offline = ClientStatementsModel(clientID: jane.id, service: service, timeZone: zone)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.statements?.map(\.month) == ["2026-11"])
        #expect(offline.owed == usd(3600))
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a statement read from the saved copy is shown, and cannot be marked paid without saying why`() async throws {
        try await serve()
        let online = StatementModel(clientID: jane.id, month: "2026-11", service: service, calendar: newYorkCalendar)
        await online.load()
        #expect(online.canPay)
        #expect(!online.payNeedsInternet)

        server.cutConnection()
        let offline = StatementModel(clientID: jane.id, month: "2026-11", service: service, calendar: newYorkCalendar)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.statement?.totals.clientTotal == usd(3600))
        #expect(offline.savedCopy != nil)
        #expect(!offline.canPay)
        #expect(offline.payNeedsInternet)
        // Asked anyway, nothing is sent.
        #expect(await offline.pay(paidOn: "2026-12-01", note: "") == nil)
        #expect(!server.requests.contains { $0.hasSuffix("/payout") })
    }

    @Test
    func `the Money screen shows the month's saved figures with no connection`() async throws {
        try await serve()
        let now = day(2026, 12, 13)
        let online = MoneyModel(service: service, calendar: newYorkCalendar, now: { now })
        await online.load()
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = MoneyModel(service: service, calendar: newYorkCalendar, now: { now })
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.isCurrent)
        #expect(offline.payday?.owedTotal == usd(3600))
        #expect(offline.takeHome?.takeHome == usd(5400))
        #expect(offline.supplies?.category == "Supplies")
        #expect(offline.savedCopy != nil)

        // A month never opened has no copy: the screen says it cannot reach Listora.
        await offline.step(-1)
        #expect(offline.phase == .failed(message: APIFailure.networkUnavailable.message))
        #expect(!offline.isCurrent)
    }

    @Test
    func `a sale's split shows from the saved copy`() async throws {
        try await serve()
        let online = SaleSplitModel(saleID: "sale-1", service: service, timeZone: zone)
        await online.load()
        #expect(online.hasLines)

        server.cutConnection()
        let offline = SaleSplitModel(saleID: "sale-1", service: service, timeZone: zone)
        await offline.load()
        #expect(offline.hasLines)
        #expect(offline.split?.lines.first?.clientShare == usd(3600))
        #expect(offline.savedCopy != nil)
    }

    @Test
    func `with no connection and nothing saved a screen says it cannot reach Listora, as before`() async throws {
        try await serve()
        server.cutConnection()
        let model = ClientStatementsModel(clientID: jane.id, service: service, timeZone: zone)

        await model.load()

        #expect(model.statements == nil)
        #expect(model.savedCopy == nil)
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }

    @Test
    func `signing out erases what was saved: the next person sees none of it`() async throws {
        try await serve()
        let model = ClientStatementsModel(clientID: jane.id, service: service, timeZone: zone)
        await model.load()

        server.tokens.signOut()
        server.tokens.signIn(OfflineServer.session(of: "seller-2"))
        server.cutConnection()
        let next = ClientStatementsModel(clientID: jane.id, service: service, timeZone: zone)
        await next.load()

        #expect(next.statements == nil)
        #expect(next.phase == .failed(message: APIFailure.networkUnavailable.message))
    }
}

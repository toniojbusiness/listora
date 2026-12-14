import Core
import Foundation
import Testing
@testable import ConsignmentFeature

@MainActor
struct ConsignmentEnvironmentTests {
    private func environment(_ service: FakeConsignmentService) -> ConsignmentEnvironment {
        ConsignmentEnvironment(service: service, calendar: newYorkCalendar, now: { day(2026, 12, 13) })
    }

    private let client = ClientReference(
        id: "client-jane",
        number: 1,
        name: "Jane Roe",
        codeLetters: "JR",
        colorName: "coral",
    )

    @Test
    func `the money section is drawn for a client and for everyone, not for the seller's own items`() {
        let environment = environment(FakeConsignmentService())
        #expect(environment.clientSection(for: .client(client)) != nil)
        #expect(environment.clientSection(for: .everyone) != nil)
        // The seller's own and unsorted items have no split.
        #expect(environment.clientSection(for: .own) == nil)
        #expect(environment.clientSection(for: .unsorted) == nil)
    }

    @Test
    func `the Settings row says nothing until this month is read`() async {
        let environment = environment(FakeConsignmentService())
        #expect(environment.summary == nil)
        await environment.refresh()
        #expect(environment.summary == MoneySummary(text: "$36.00 owed to clients for December", needsAttention: false))
    }

    @Test
    func `a sale waiting for its site's payout needs the seller`() async {
        let service = FakeConsignmentService(statement: makeStatement(lines: [line(basis: .estimated)]))
        let environment = environment(service)
        await environment.refresh()
        #expect(environment.summary == MoneySummary(
            text: "1 sold item needs the payout its site showed",
            needsAttention: true,
        ))

        service.currentStatement = makeStatement(lines: [line(basis: .estimated), line(basis: .estimated)])
        await environment.refresh()
        #expect(environment.summary?.text == "2 sold items need the payout their site showed")
    }

    @Test
    func `once the clients are paid the row says so, and with nothing owed or paid it keeps its own words`() async {
        let service = FakeConsignmentService()
        let environment = environment(service)
        service.currentStatement = makeStatement(
            lines: [line()],
            payout: .init(paidOn: "2026-12-05", amount: usd(3600), markedAt: .init(timeIntervalSince1970: 0)),
        )
        await environment.refresh()
        #expect(environment.summary == MoneySummary(text: "$36.00 paid to clients for December", needsAttention: false))

        service.currentStatement = makeStatement(lines: [])
        await environment.refresh()
        #expect(environment.summary == nil)
    }

    @Test
    func `signing out forgets what was read`() async {
        let environment = environment(FakeConsignmentService())
        await environment.refresh()
        #expect(environment.summary != nil)
        environment.signedOut()
        #expect(environment.summary == nil)
        #expect(environment.overview.payday == nil)
    }
}

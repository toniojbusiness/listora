import APIClient
import Foundation
import Testing
@testable import ConsignmentFeature

@MainActor
struct StatementModelTests {
    /// December 13, 2026 in New York.
    private func model(_ service: FakeConsignmentService) -> StatementModel {
        StatementModel(
            clientID: jane.id,
            month: "2026-11",
            service: service,
            calendar: newYorkCalendar,
            now: { day(2026, 12, 13) },
        )
    }

    private func payments(_ service: FakeConsignmentService) -> [(StatementPaymentRequest, key: String)] {
        service.calls.compactMap { call in
            if case let .pay(_, _, payment, key) = call {
                return (payment, key)
            }
            return nil
        }
    }

    @Test
    func `it reads the client's month in the seller's time zone`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.statement?.totals.clientTotal == usd(3600))
        #expect(model.today == "2026-12-13")
        #expect(model.year == 2026)
        #expect(service.calls == [.statement(jane.id, month: "2026-11", timeZone: "America/New_York")])
    }

    @Test
    func `a statement with an estimated line cannot be marked paid`() async {
        let service = FakeConsignmentService(statement: makeStatement(lines: [line(basis: .estimated)]))
        let model = model(service)
        await model.load()
        #expect(!model.canPay)
        #expect(model.statement?.payBlocker?.value1 == .estimatedLines)
        // Asked anyway, it sends nothing.
        let refused = await model.pay(paidOn: "2026-12-05", note: "")
        #expect(refused == nil)
        #expect(payments(service).isEmpty)
    }

    @Test
    func `typing the site's payout for a line reads the statement again, now payable`() async {
        let service = FakeConsignmentService(statement: makeStatement(lines: [line(basis: .estimated)]))
        let model = model(service)
        await model.load()
        let refused = await model.setPayout(saleID: "sale-1", cents: 8250)
        #expect(refused == nil)
        #expect(model.canPay)
        #expect(model.statement?.totals.clientTotal == usd(3300))
        #expect(service.calls.suffix(2) == [
            .setSitePayout("sale-1", cents: 8250),
            .statement(jane.id, month: "2026-11", timeZone: "America/New_York"),
        ])
    }

    @Test
    func `marking paid sends the total shown, the day, and the note, and shows the paid statement`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        #expect(model.canPay)
        let refused = await model.pay(paidOn: "2026-12-05", note: "  Paid at pickup  ")
        #expect(refused == nil)
        let sent = payments(service)
        #expect(sent.count == 1)
        #expect(sent.first?.0 == StatementPaymentRequest(
            paidOn: "2026-12-05",
            timeZone: "America/New_York",
            expectedTotal: usd(3600),
            note: "Paid at pickup",
        ))
        #expect(model.statement?.status.value1 == .paid)
        #expect(model.statement?.payout?.amount == usd(3600))
        // Paid, it is not offered again.
        #expect(!model.canPay)
    }

    @Test
    func `an empty note is left out`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        _ = await model.pay(paidOn: "2026-12-05", note: "   ")
        #expect(payments(service).first?.0.note == nil)
    }

    @Test
    func `a retry of the same payment keeps its key, so a lost answer pays once`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        service.fail("pay", with: .networkUnavailable)
        let first = await model.pay(paidOn: "2026-12-05", note: "")
        #expect(first == APIFailure.networkUnavailable.message)
        #expect(model.statement?.status.value1 == .open)
        let second = await model.pay(paidOn: "2026-12-05", note: "")
        #expect(second == nil)
        let sent = payments(service)
        #expect(sent.count == 2)
        #expect(sent[0].key == sent[1].key)
    }

    @Test
    func `a payment filled in differently is a new request with a new key`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        service.fail("pay", with: .networkUnavailable)
        _ = await model.pay(paidOn: "2026-12-05", note: "")
        _ = await model.pay(paidOn: "2026-12-06", note: "")
        let sent = payments(service)
        #expect(sent.count == 2)
        #expect(sent[0].key != sent[1].key)
    }

    @Test
    func `a statement that changed since it was shown is refused and read again`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        // Another sale landed on the statement meanwhile.
        service.currentStatement = makeStatement(lines: [line(), line(saleID: "sale-2", clientShare: 2000)])
        let message = "This statement changed since you opened it: it now comes to $56.00. "
            + "Check it, then mark it paid."
        service.fail("pay", with: refusal(.versionConflict, message))
        let refused = await model.pay(paidOn: "2026-12-05", note: "")
        #expect(refused == message)
        #expect(model.statement?.status.value1 == .open)
        // The new total is on screen, and paying now sends it.
        #expect(model.statement?.totals.clientTotal == usd(5600))
        _ = await model.pay(paidOn: "2026-12-05", note: "")
        #expect(payments(service).last?.0.expectedTotal == usd(5600))
    }

    @Test
    func `undoing a payout opens the statement again`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        _ = await model.pay(paidOn: "2026-12-05", note: "")
        let refused = await model.undoPayout()
        #expect(refused == nil)
        #expect(model.statement?.status.value1 == .open)
        #expect(model.canPay)
        #expect(service.calls.contains(.undo(jane.id, month: "2026-11")))
    }

    @Test
    func `an undo the server refuses says why and leaves the statement paid`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        _ = await model.pay(paidOn: "2026-12-05", note: "")
        let message = "Undo the payout for December 2026 first: only a client's latest paid statement can be undone."
        service.fail("undo", with: refusal(.invalidStateTransition, message))
        let refused = await model.undoPayout()
        #expect(refused == message)
        #expect(model.statement?.status.value1 == .paid)
    }

    @Test
    func `signed out, nothing is called`() async {
        let service = FakeConsignmentService()
        let model = StatementModel(clientID: jane.id, month: "2026-11", service: service, isSignedIn: { false })
        await model.load()
        #expect(model.phase == .signedOut)
        #expect(service.calls.isEmpty)
    }
}

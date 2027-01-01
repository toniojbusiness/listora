import APIClient
import Foundation
import Testing
@testable import ConsignmentFeature

/// Edit on a paid statement: the day and the note change, the payout stays.
@MainActor
struct PayoutCorrectionTests {
    private func paid(_ service: FakeConsignmentService) async -> StatementModel {
        let model = StatementModel(
            clientID: jane.id,
            month: "2026-11",
            service: service,
            calendar: newYorkCalendar,
            now: { day(2026, 12, 13) },
        )
        await model.load()
        _ = await model.pay(paidOn: "2026-12-05", note: "Sent Saturday")
        return model
    }

    private func corrections(_ service: FakeConsignmentService) -> [FakeConsignmentService.Call] {
        service.calls.filter { call in
            if case .correctPayout = call {
                return true
            }
            return false
        }
    }

    @Test
    func `a paid statement's day and note are corrected by themselves, and the payout stays paid`() async {
        let service = FakeConsignmentService()
        let model = await paid(service)
        let amount = model.statement?.payout?.amount
        // Only the day differs, so the note is not sent.
        let refused = await model.correctPayout(paidOn: "2026-12-03", note: "Sent Saturday")
        #expect(refused == nil)
        // The note is emptied, which removes it; the day is already right and is not sent.
        _ = await model.correctPayout(paidOn: "2026-12-03", note: "  ")
        #expect(corrections(service) == [
            .correctPayout(jane.id, month: "2026-11", paidOn: "2026-12-03", note: nil),
            .correctPayout(jane.id, month: "2026-11", paidOn: nil, note: ""),
        ])
        #expect(model.statement?.payout?.paidOn == "2026-12-03")
        #expect(model.statement?.payout?.note == nil)
        #expect(model.statement?.payout?.amount == amount)
        #expect(model.statement?.status.value1 == .paid)
        #expect(!service.calls.contains(.undo(jane.id, month: "2026-11")))
    }

    @Test
    func `a payout saved as it is sends nothing`() async {
        let service = FakeConsignmentService()
        let model = await paid(service)
        let refused = await model.correctPayout(paidOn: "2026-12-05", note: " Sent Saturday ")
        #expect(refused == nil)
        #expect(corrections(service).isEmpty)
    }

    @Test
    func `a correction the server refuses says why and leaves the payout as it was`() async {
        let service = FakeConsignmentService()
        let model = await paid(service)
        let message = "The day it was paid must not be after today."
        service.fail("correctPayout", with: refusal(.validationFailed, message, status: 422))
        let refused = await model.correctPayout(paidOn: "2026-12-12", note: "Sent Saturday")
        #expect(refused == message)
        #expect(model.statement?.payout?.paidOn == "2026-12-05")
        #expect(model.statement?.payout?.note == "Sent Saturday")
        #expect(!model.isSaving)
    }

    @Test
    func `an open statement has no payout to correct`() async {
        let service = FakeConsignmentService()
        let model = StatementModel(clientID: jane.id, month: "2026-11", service: service, calendar: newYorkCalendar)
        await model.load()
        let refused = await model.correctPayout(paidOn: "2026-12-03", note: "A note")
        #expect(refused == nil)
        #expect(corrections(service).isEmpty)
    }
}

import APIClient
import Foundation
import Testing
@testable import ConsignmentFeature

/// Whether someone is signed in, for a test that signs out halfway.
@MainActor
private final class Session {
    var isSignedIn = true
}

@MainActor
struct MoneyModelTests {
    /// December 13, 2026 in New York.
    private func model(_ service: FakeConsignmentService) -> MoneyModel {
        MoneyModel(service: service, calendar: newYorkCalendar, now: { day(2026, 12, 13) })
    }

    @Test
    func `it opens on this month and reads payday, take-home, and supplies for it`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        #expect(model.month.id == "2026-12")
        #expect(!model.isCurrent)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.isCurrent)
        #expect(model.payday?.owedTotal == usd(3600))
        #expect(model.takeHome?.takeHome == usd(5400))
        #expect(model.supplies?.category == "Supplies")
        #expect(Set(service.calls) == [
            .payday("2026-12", timeZone: "America/New_York"),
            .takeHome("2026-12", timeZone: "America/New_York"),
            .supplies("2026-12"),
        ])
    }

    @Test
    func `it steps back a month and forward again, never past this month`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        #expect(!model.canStepForward)
        await model.step(1)
        #expect(model.month.id == "2026-12")

        await model.step(-1)
        #expect(model.month.id == "2026-11")
        #expect(model.isCurrent)
        #expect(model.payday?.month == "2026-11")
        #expect(model.canStepForward)

        await model.step(1)
        #expect(model.month.id == "2026-12")
        #expect(model.payday?.month == "2026-12")
    }

    @Test
    func `one failed read of the three fails the month and says why`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        service.fail("takeHome", with: .networkUnavailable)
        await model.load()
        #expect(model.phase == .failed(message: APIFailure.networkUnavailable.message))
        #expect(!model.isCurrent)

        // Read again, it is all there.
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.isCurrent)

        // A later failure keeps what was read on screen.
        service.fail("payday", with: .networkUnavailable)
        await model.load()
        #expect(model.phase == .failed(message: APIFailure.networkUnavailable.message))
        #expect(model.isCurrent)
    }

    @Test
    func `a supplies purchase is recorded under the log's category, then everything is read again`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        let purchase = SupplyPurchase(day: "2026-12-10", description: "Invented poly mailers", amountCents: 1200)
        let refused = await model.addSupply(purchase, idempotencyKey: "key-1")
        #expect(refused == nil)
        #expect(service.calls.contains(.addSupply(purchase, category: "Supplies", key: "key-1")))
        #expect(model.supplies?.entries.map(\.description) == ["Invented poly mailers"])
        #expect(model.supplies?.total == usd(1200))
        // The take-home follows: $54.00 less the $12.00 of supplies.
        #expect(model.takeHome?.takeHome == usd(4200))
        #expect(!model.isSavingSupply)
    }

    @Test
    func `a purchase the server refuses is said in its words and nothing changes`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        service.fail("addSupply", with: refusal(.validationFailed, "incurredOn must not be after today", status: 422))
        let refused = await model.addSupply(
            SupplyPurchase(day: "2026-12-30", description: nil, amountCents: 500),
            idempotencyKey: "key-1",
        )
        #expect(refused == "incurredOn must not be after today")
        #expect(model.supplies?.entries.isEmpty == true)
    }

    @Test
    func `a purchase she opened is changed under the log's category, and the take-home follows`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        _ = await model.addSupply(
            SupplyPurchase(day: "2026-12-10", description: "Invented tape", amountCents: 800),
            idempotencyKey: "key-1",
        )
        let id = model.supplies?.entries.first?.id ?? ""
        let changed = SupplyPurchase(day: "2026-12-09", description: "Invented tape, two rolls", amountCents: 1400)
        #expect(await model.changeSupply(id: id, to: changed) == nil)
        #expect(service.calls.contains(.changeSupply(id, changed, category: "Supplies")))
        #expect(model.supplies?.entries.map(\.description) == ["Invented tape, two rolls"])
        #expect(model.supplies?.entries.map(\.incurredOn) == ["2026-12-09"])
        // The take-home follows: $54.00 less the $14.00 it now cost.
        #expect(model.takeHome?.takeHome == usd(4000))
        // Refused, it says why in the server's words and the purchase stays as it was.
        service.fail(
            "changeSupply",
            with: refusal(.validationFailed, "incurredOn must not be after today", status: 422),
        )
        let later = SupplyPurchase(day: "2026-12-30", description: nil, amountCents: 100)
        #expect(await model.changeSupply(id: id, to: later) == "incurredOn must not be after today")
        #expect(model.supplies?.total == usd(1400))
        #expect(!model.isSavingSupply)
    }

    @Test
    func `removing a purchase takes it off the log and gives the take-home back`() async {
        let service = FakeConsignmentService()
        let model = model(service)
        await model.load()
        _ = await model.addSupply(
            SupplyPurchase(day: "2026-12-10", description: "Invented tape", amountCents: 800),
            idempotencyKey: "key-1",
        )
        let id = model.supplies?.entries.first?.id ?? ""
        let refused = await model.deleteSupply(id: id)
        #expect(refused == nil)
        #expect(model.supplies?.entries.isEmpty == true)
        #expect(model.takeHome?.takeHome == usd(5400))
    }

    @Test
    func `signed out, it forgets what it read and calls nothing`() async {
        let service = FakeConsignmentService()
        let session = Session()
        let model = MoneyModel(
            service: service,
            calendar: newYorkCalendar,
            now: { day(2026, 12, 13) },
            isSignedIn: { session.isSignedIn },
        )
        await model.load()
        #expect(model.payday != nil)
        session.isSignedIn = false
        let before = service.calls.count
        await model.load()
        #expect(model.phase == .signedOut)
        #expect(model.payday == nil)
        #expect(model.takeHome == nil)
        #expect(model.supplies == nil)
        #expect(service.calls.count == before)
    }
}

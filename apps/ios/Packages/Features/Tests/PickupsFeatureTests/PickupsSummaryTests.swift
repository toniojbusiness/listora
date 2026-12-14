import Foundation
import Testing
@testable import PickupsFeature

/// The line under Pickups in Settings > Business: what is due back, from every client's clock.
@MainActor
struct PickupsSummaryTests {
    private func model(_ service: FakePickupsService, clientID: String?, summary: PickupsSummary) -> PickupClockModel {
        PickupClockModel(
            clientID: clientID,
            service: service,
            summary: summary,
            now: { fixtureNow },
            timeZone: { newYork },
        )
    }

    private func busyClock() throws -> PickupClock {
        try clock(
            pickups: [pickupObject()],
            giveBack: [itemObject(), itemObject(id: "item-2", code: "JR002", overrides: ["liveOn": []])],
        )
    }

    @Test
    func `the Settings row says what is due back, from every client's clock only`() async throws {
        let service = try FakePickupsService(clocks: [.success(busyClock()), .success(busyClock())])
        let summary = PickupsSummary(service: service, timeZone: { newYork })
        #expect(summary.text == nil)

        // One client's clock says nothing about the others.
        await model(service, clientID: "client-1", summary: summary).load()
        #expect(summary.text == nil)
        await model(service, clientID: nil, summary: summary).load()
        #expect(summary.text == "2 items to give back")
        #expect(summary.needsAttention)

        summary.update(giveBack: 1, stillListed: 4)
        #expect(summary.text == "1 item to give back")
        summary.update(giveBack: 0, stillListed: 1)
        #expect(summary.text == "1 returned item is still listed")
        #expect(summary.needsAttention)
        summary.update(giveBack: 0, stillListed: 0)
        #expect(summary.text == nil)
        #expect(!summary.needsAttention)
    }

    @Test
    func `the Settings row refreshes by itself, keeps its line on a failure, and forgets at sign-out`() async throws {
        let service = try FakePickupsService(clocks: [.success(busyClock())])
        let summary = PickupsSummary(service: service, timeZone: { newYork })
        await summary.refresh()
        #expect(service.calls == [.clock(clientID: nil, timeZone: "America/New_York")])
        #expect(summary.text == "2 items to give back")
        await summary.refresh()
        #expect(summary.text == "2 items to give back")
        summary.clear()
        #expect(summary.text == nil)
        #expect(!summary.needsAttention)

        let signedOut = PickupsSummary(service: service, isSignedIn: { false })
        await signedOut.refresh()
        #expect(service.calls.count == 2)
    }

    @Test
    func `an item's card shows its pickup's days left in the server's words, once any clock was read`() async throws {
        let service = try FakePickupsService(clocks: [.success(clock(pickups: [
            pickupObject(),
            pickupObject(id: "pickup-2", overrides: ["stage": "selling", "daysLeftLabel": "62 days left"]),
        ]))])
        let summary = PickupsSummary(service: service, timeZone: { newYork })
        #expect(summary.cardTag(pickupID: "pickup-1", isReturned: false, isSold: false) == nil)

        // One client's clock is enough: it names its pickups' days.
        await model(service, clientID: "client-1", summary: summary).load()
        let due = summary.cardTag(pickupID: "pickup-1", isReturned: false, isSold: false)
        #expect(due?.label == "Goes back today")
        #expect(due?.style == .tone(.failed))
        let plenty = summary.cardTag(pickupID: "pickup-2", isReturned: false, isSold: false)
        #expect(plenty?.label == "62 days left")
        #expect(plenty?.style == .plain)

        // Off the clock: sold, given back, in no pickup, or a pickup not read.
        #expect(summary.cardTag(pickupID: "pickup-1", isReturned: false, isSold: true) == nil)
        #expect(summary.cardTag(pickupID: "pickup-1", isReturned: true, isSold: false) == nil)
        #expect(summary.cardTag(pickupID: nil, isReturned: false, isSold: false) == nil)
        #expect(summary.cardTag(pickupID: "pickup-9", isReturned: false, isSold: false) == nil)

        summary.clear()
        #expect(summary.cardTag(pickupID: "pickup-1", isReturned: false, isSold: false) == nil)
    }

    @Test
    func `the environment hands another feature the days left, loud from the heads-up on`() async throws {
        let service = try FakePickupsService(clocks: [.success(clock(pickups: [
            pickupObject(overrides: ["stage": "heads_up", "daysLeftLabel": "12 days left"]),
            pickupObject(id: "pickup-2", overrides: ["stage": "selling", "daysLeftLabel": "62 days left"]),
        ]))])
        let environment = PickupsEnvironment(service: service)
        #expect(environment.daysLeft(pickupID: "pickup-1", isReturned: false, isSold: false) == nil)
        await environment.refresh()
        let soon = try #require(environment.daysLeft(pickupID: "pickup-1", isReturned: false, isSold: false))
        #expect(soon.text == "12 days left")
        #expect(soon.systemImage == "clock")
        #expect(soon.needsAttention)
        let later = try #require(environment.daysLeft(pickupID: "pickup-2", isReturned: false, isSold: false))
        #expect(later.text == "62 days left")
        #expect(!later.needsAttention)
        environment.signedOut()
        #expect(environment.daysLeft(pickupID: "pickup-1", isReturned: false, isSold: false) == nil)
        #expect(environment.settingsLine == nil)
    }
}

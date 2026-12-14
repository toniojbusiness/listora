import APIClient
import DesignSystem
import Foundation
import ListoraAPI
import SwiftUI
import Testing
@testable import TodayFeature

/// Today's cards about a client's pickup (docs/features/pickups.md): what each shows, the screen
/// its action opens, and the device's time zone the summary is asked for in.
struct PickupCardTests {
    /// Noon on Monday, 1 March 2027, in UTC.
    private let now = Date(timeIntervalSince1970: 1_803_902_400)
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }

    private func pickupCard(kind: String, urgency: String, title: String, opensPickups: Bool = true)
        throws -> TodayCardContent
    {
        try TodayCardContent(
            card(
                id: "\(kind):pickup-1",
                kind: kind,
                urgency: urgency,
                title: title,
                action: ["label": "Open Give back list", "destination": "pickups", "clientId": "client-1"],
                extra: ["pickup": [
                    "pickupId": "pickup-1", "clientId": "client-1", "clientNumber": 1, "clientColor": "coral",
                    "pickedUpOn": "2026-12-01", "finishListingBy": "2026-12-15", "goesBackOn": "2027-03-01",
                    "daysLeft": 0, "itemCount": 2,
                ]],
            ),
            now: now,
            calendar: calendar,
            opensPickups: opensPickups,
        )
    }

    @Test
    func `a give back card says whose items they are and when they were due, and opens the client's pickups`() throws {
        let content = try pickupCard(kind: "give_back", urgency: "high", title: "Give back 2 items to Client 1")
        #expect(content.title == "Give back 2 items to Client 1")
        #expect(content.urgency == .init(label: "Soon", tone: .neutral))
        #expect(content.systemImage == "arrow.uturn.backward")
        #expect(content.iconTone == .actionNeeded)
        #expect(content.facts == [
            .init(text: "Client 1", systemImage: "person.crop.circle"),
            .init(text: "Due back Mar 1", systemImage: "exclamationmark.circle", tone: .actionNeeded),
        ])
        #expect(content.action == .init(label: "Open Give back list", destination: .pickups(clientID: "client-1")))
    }

    @Test
    func `a listing card says the day to finish by, and looks pressing once that day came`() throws {
        let soon = try pickupCard(
            kind: "finish_listing",
            urgency: "normal",
            title: "2 of Client 1's items still to list",
        )
        #expect(soon.systemImage == "bag")
        #expect(soon.iconTone == nil)
        #expect(soon.facts.last == .init(text: "Finish by Dec 15, 2026", systemImage: "calendar"))
        let late = try pickupCard(kind: "finish_listing", urgency: "high", title: "2 of Client 1's items still to list")
        #expect(late.iconTone == .actionNeeded)
        #expect(late.facts.last == .init(
            text: "Finish by Dec 15, 2026",
            systemImage: "exclamationmark.circle",
            tone: .actionNeeded,
        ))
    }

    @Test
    func `a heads-up card says the day the items go back`() throws {
        let content = try pickupCard(
            kind: "pickup_heads_up",
            urgency: "normal",
            title: "Client 1's items go back in 12 days",
        )
        #expect(content.systemImage == "clock")
        #expect(content.urgency == nil)
        #expect(content.facts.last == .init(text: "Goes back Mar 1", systemImage: "calendar"))
    }

    @Test
    func `a calendar day reads as the seller wrote it, in every time zone`() {
        var tokyo = Calendar(identifier: .gregorian)
        tokyo.timeZone = TimeZone(identifier: "Asia/Tokyo") ?? .current
        var honolulu = Calendar(identifier: .gregorian)
        honolulu.timeZone = TimeZone(identifier: "Pacific/Honolulu") ?? .current
        #expect(TodayCardContent.calendarDay("2027-03-01", now: now, calendar: tokyo) == "Mar 1")
        #expect(TodayCardContent.calendarDay("2027-03-01", now: now, calendar: honolulu) == "Mar 1")
        #expect(TodayCardContent.calendarDay("2028-02-29", now: now, calendar: calendar) == "Feb 29, 2028")
        #expect(TodayCardContent.calendarDay("someday", now: now, calendar: calendar) == "someday")
    }

    @Test
    func `a pickup card has no button until the app can open pickups`() throws {
        let content = try pickupCard(
            kind: "give_back", urgency: "high", title: "Give back 2 items to Client 1", opensPickups: false,
        )
        #expect(content.action == nil)
        #expect(content.title == "Give back 2 items to Client 1")
    }

    @Test
    @MainActor
    func `the summary is asked for in this device's time zone, and its pickup cards follow the app's wiring`(
    ) async throws {
        let giveBack = try card(
            id: "give_back:pickup-1",
            kind: "give_back",
            urgency: "high",
            title: "Give back 2 items to Client 1",
            action: ["label": "Open Give back list", "destination": "pickups", "clientId": "client-1"],
        )
        let service = try FakeTodayService(todays: [
            .success(today(cards: [giveBack])),
            .success(today(cards: [giveBack])),
        ])
        let zone = TimeZone(identifier: "America/Chicago") ?? .current
        let wiring = Wiring()
        let model = TodayModel(service: service, timeZone: { zone }, opensPickups: { wiring.opensPickups })

        await model.load()
        #expect(service.askedTimeZones == ["America/Chicago"])
        #expect(model.cards.first?.action == nil)

        wiring.opensPickups = true
        await model.load()
        #expect(model.cards.first?.action?.destination == .pickups(clientID: "client-1"))
    }

    @Test
    @MainActor
    func `the environment's model opens pickups exactly when the app set their screen`() async throws {
        let giveBack = try card(
            kind: "give_back",
            title: "Give back 1 item to Client 1",
            action: ["label": "Open Give back list", "destination": "pickups", "clientId": "client-1"],
        )
        let service = try FakeTodayService(todays: [
            .success(today(cards: [giveBack])),
            .success(today(cards: [giveBack])),
        ])
        let environment = TodayEnvironment(service: service)
        let model = environment.makeModel()
        await model.load()
        #expect(model.cards.first?.action == nil)

        environment.pickupsDestination = { _ in AnyView(EmptyView()) }
        await model.load()
        #expect(model.cards.first?.action?.destination == .pickups(clientID: "client-1"))
    }
}

/// Whether the app has handed Today the pickups screen, for a test to change between loads.
@MainActor
private final class Wiring {
    var opensPickups = false
}

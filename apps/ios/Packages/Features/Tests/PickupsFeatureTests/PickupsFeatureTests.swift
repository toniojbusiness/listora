import DesignSystem
import Foundation
import ListoraAPI
import Testing
@testable import PickupsFeature

/// What the pickups screens show of the server's clock: a calendar day as the seller wrote it,
/// a pickup's card, and an item's row.
struct PickupContentTests {
    @Test
    func `a calendar day reads as written, whatever the time zone, with the year when it is another`() {
        #expect(PickupDay.label("2027-03-01", now: fixtureNow, locale: english) == "Mar 1")
        #expect(PickupDay.label("2027-12-31", now: fixtureNow, locale: english) == "Dec 31")
        #expect(PickupDay.label("2026-12-01", now: fixtureNow, locale: english) == "Dec 1, 2026")
        #expect(PickupDay.label("2028-02-29", now: fixtureNow, locale: english) == "Feb 29, 2028")
        // Not a day: shown as sent, never guessed.
        #expect(PickupDay.label("2027-02-30", now: fixtureNow, locale: english) == "2027-02-30")
        #expect(PickupDay.label("soon", now: fixtureNow, locale: english) == "soon")
        #expect(PickupDay.date("2027-13-01") == nil)
    }

    @Test
    func `the day picked on the device is sent as that calendar day, late evening included`() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = newYork
        // 23:30 on March 1 in New York is already March 2 in UTC.
        let evening = try #require(calendar.date(from: DateComponents(
            year: 2027,
            month: 3,
            day: 1,
            hour: 23,
            minute: 30,
        )))
        #expect(PickupDay.string(from: evening, calendar: calendar) == "2027-03-01")
        let picker = try #require(PickupDay.pickerDate("2026-12-01", calendar: calendar))
        #expect(PickupDay.string(from: picker, calendar: calendar) == "2026-12-01")
    }

    @Test
    func `a pickup's card says its day, its two dates, its days left, and its items`() throws {
        let pickup = try decode(ClockPickup.self, pickupObject())
        let card = PickupCardContent(pickup, now: fixtureNow, locale: english)
        #expect(card.id == "pickup-1")
        #expect(card.title == "Picked up Dec 1, 2026")
        #expect(card.finishListingBy == "Finish listing by Dec 15, 2026")
        #expect(card.goesBackOn == "Goes back Mar 1")
        #expect(card.daysLeft == DaysLeftTag(label: "Goes back today", stage: .giveBack))
        #expect(card.daysLeft.style == .tone(.failed))
        #expect(card.listingOverdue)
        #expect(card.tally == "1 to list · 1 listed · 1 sold")
        #expect(card.isOpen)
        #expect(!card.isEmpty)
        #expect(card.client.label == "Client 1")
        #expect(card.client.heading == "Client 1 - Jane Roe - JR")
        #expect(card.client.colorName == "coral")
    }

    @Test
    func `the days left look more pressing from the heads-up, and plain before`() throws {
        let style = { (stage: String) throws -> BrightTag.Style in
            let pickup = try decode(ClockPickup.self, pickupObject(overrides: ["stage": stage]))
            return PickupCardContent(pickup, now: fixtureNow, locale: english).daysLeft.style
        }
        #expect(try style("listing") == .plain)
        #expect(try style("selling") == .plain)
        #expect(try style("heads_up") == .tone(.actionNeeded))
        #expect(try style("give_back") == .tone(.failed))
        // A stage added after this build: the server's words still show, plainly.
        #expect(try style("extended") == .plain)
    }

    @Test
    func `a new pickup has no items yet, and a finished one reads quieter`() throws {
        let empty = try decode(
            ClockPickup.self,
            pickupObject(tally: ["items": 0, "toList": 0, "listed": 0, "sold": 0, "out": 0]),
        )
        let card = PickupCardContent(empty, now: fixtureNow, locale: english)
        #expect(card.tally == "No items yet")
        #expect(card.isEmpty)

        let done = try decode(ClockPickup.self, pickupObject(
            overrides: ["open": false, "listingOverdue": false],
            tally: ["items": 5, "toList": 0, "listed": 0, "archived": 0, "sold": 3, "returned": 2, "out": 0],
        ))
        let finished = PickupCardContent(done, now: fixtureNow, locale: english)
        #expect(!finished.isOpen)
        #expect(finished.tally == "3 sold · 2 returned")
        #expect(finished.daysLeft.style == .plain)
    }

    @Test
    func `giving an item back, and ending a returned item's listings, each ask first and say what ends`() throws {
        let item = try PickupItemContent(decode(ClockItem.self, itemObject()))
        let name = item.code ?? item.name
        let giveBack = PickupRemovals.confirmation(for: .init(item: item, action: .giveBack))
        #expect(giveBack.title == "Give \(name) back?")
        #expect(giveBack.message.contains("ends its listings on your shops"))
        #expect(giveBack.message.contains("The item, its photos, and its history stay in Listora."))
        #expect(giveBack.choices.map(\.id) == ["pickups.confirmReturn"])
        #expect(giveBack.choices.map(\.removes) == [true])
        let takeDown = PickupRemovals.confirmation(for: .init(item: item, action: .takeDown))
        #expect(takeDown.title == "End the listings of \(name)?")
        #expect(takeDown.message.contains("You already gave this item back"))
        #expect(takeDown.choices.map(\.id) == ["pickups.confirmTakeDown"])
        #expect(giveBack.id != takeDown.id)
    }

    @Test
    func `an item's row names it by title and client code, never by the system code`() throws {
        let item = try PickupItemContent(decode(ClockItem.self, itemObject()))
        #expect(item.name == "Wool coat")
        #expect(item.code == "JR001")
        #expect(item.subtitle == "JR001 · Listed · $28")
        #expect(item.daysLeft.label == "Goes back today")
        #expect(item.daysLeft.style == .tone(.failed))
        #expect(item.canReturn)
        #expect(!item.isReturned)
        #expect(item.stillUp == nil)
        #expect(!item.subtitle.contains(item.sku))

        // Without a title the code is the name, and is not said twice.
        let untitled = try PickupItemContent(decode(ClockItem.self, itemObject(title: nil)))
        #expect(untitled.name == "JR001")
        #expect(untitled.subtitle == "Listed · $28")
        let bare = try PickupItemContent(decode(ClockItem.self, itemObject(code: nil, title: nil)))
        #expect(bare.name == "Untitled item")
    }

    @Test
    func `a returned item whose listing is still up says where, and a sold one cannot go back`() throws {
        let object = itemObject(overrides: [
            "state": "returned", "stage": "done", "daysLeftLabel": "Returned", "returnedOn": "2027-03-01",
            "liveOn": ["poshmark", "depop", "ebay"],
        ])
        let english = Locale(identifier: "en_US")
        let march = try #require(PickupDay.date("2027-03-05"))
        let returned = try PickupItemContent(decode(ClockItem.self, object), now: march, locale: english)
        #expect(returned.isReturned)
        #expect(!returned.canReturn)
        // The day it went back, as Inventory's cards say it.
        #expect(returned.state == "Returned Mar 1")
        #expect(returned.subtitle.contains("Returned Mar 1"))
        let later = try #require(PickupDay.date("2028-01-05"))
        #expect(try PickupItemContent(decode(ClockItem.self, object), now: later, locale: english).state
            == "Returned Mar 1, 2027")
        #expect(returned.stillUp == "Still up on Poshmark, Depop, and eBay")
        #expect(returned.daysLeft.label == "Returned")

        let sold = try PickupItemContent(decode(ClockItem.self, itemObject(overrides: [
            "status": "sold", "state": "sold", "stage": "done", "daysLeftLabel": "Sold", "liveOn": [],
        ])))
        #expect(!sold.canReturn)
        #expect(sold.stillUp == nil)
        #expect(sold.daysLeft.style == .tone(.success))

        #expect(PickupFormatting.list(["Depop"]) == "Depop")
        #expect(PickupFormatting.list(["Depop", "Poshmark"]) == "Depop and Poshmark")
    }

    @Test
    func `an item on the heads-up, on time, or put away keeps the server's words`() throws {
        let row = { (overrides: [String: Any]) throws -> PickupItemContent in
            try PickupItemContent(decode(ClockItem.self, itemObject(overrides: overrides)))
        }
        let headsUp = try row(["stage": "heads_up", "daysLeft": 12, "daysLeftLabel": "12 days left"])
        #expect(headsUp.daysLeft.label == "12 days left")
        #expect(headsUp.daysLeft.style == .tone(.actionNeeded))
        let onTime = try row([
            "stage": "on_time",
            "state": "to_list",
            "status": "ready",
            "daysLeftLabel": "62 days left",
        ])
        #expect(onTime.daysLeft.style == .plain)
        #expect(onTime.state == "To list")
        #expect(onTime.canReturn)
        let putAway = try row(["state": "archived", "status": "archived"])
        #expect(putAway.state == "Put away")
        #expect(putAway.canReturn)
    }
}

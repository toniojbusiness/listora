import Core
import DesignSystem
import Foundation
import ListoraAPI

/// The days left of a pickup or an item as a bright tag: the server's words, and how pressing
/// they look.
struct DaysLeftTag: Equatable {
    let label: String
    let systemImage: String
    let style: BrightTag.Style

    /// A pickup's days: plain while there is time, a warning from the heads-up, and failed-red
    /// once it is due back.
    init(label: String, stage: Components.Schemas.KnownPickupStage?) {
        self.label = label
        systemImage = "clock"
        style = switch stage {
        case .giveBack: .tone(.failed)
        case .headsUp: .tone(.actionNeeded)
        case .listing, .selling, nil: .plain
        }
    }

    /// An item's place on the clock: its pickup's days while it is still out, otherwise "Sold" or
    /// "Returned".
    init(_ item: ClockItem) {
        label = item.daysLeftLabel
        switch item.stage.value1 {
        case .giveBack:
            systemImage = "clock"
            style = .tone(.failed)
        case .headsUp:
            systemImage = "clock"
            style = .tone(.actionNeeded)
        case .done:
            systemImage = "checkmark"
            style = item.state.value1 == .sold ? .tone(.success) : .plain
        case .onTime, nil:
            systemImage = "clock"
            style = .plain
        }
    }
}

/// What one pickup's card shows, from the server's pickup: the day, its client, the days left,
/// the two dates that follow from the day, and its items in a line. Dates read as the seller
/// wrote them, in words; the days and the stage are the server's.
struct PickupCardContent: Equatable, Identifiable {
    let id: String
    let client: ClientReference
    /// The pickup day as the server keeps it, `YYYY-MM-DD`.
    let day: String
    /// "Picked up Dec 1".
    let title: String
    let daysLeft: DaysLeftTag
    /// "Finish listing by Dec 15".
    let finishListingBy: String
    /// True once that day passed with items still to list.
    let listingOverdue: Bool
    /// "Goes back Mar 1".
    let goesBackOn: String
    /// "1 to list · 2 listed · 1 sold", or "No items yet".
    let tally: String
    /// False once every item sold or went back.
    let isOpen: Bool
    /// Only a pickup nothing came in can be deleted.
    let isEmpty: Bool

    init(_ pickup: ClockPickup, now: Date, locale: Locale = .current) {
        id = pickup.id
        client = ClientReference(pickup.client)
        day = pickup.pickedUpOn
        title = "Picked up \(PickupDay.label(pickup.pickedUpOn, now: now, locale: locale))"
        daysLeft = DaysLeftTag(label: pickup.daysLeftLabel, stage: pickup.open ? pickup.stage.value1 : .selling)
        finishListingBy = "Finish listing by \(PickupDay.label(pickup.finishListingBy, now: now, locale: locale))"
        listingOverdue = pickup.listingOverdue
        goesBackOn = "Goes back \(PickupDay.label(pickup.goesBackOn, now: now, locale: locale))"
        tally = Self.tally(pickup.tally)
        isOpen = pickup.open
        isEmpty = pickup.tally.items == 0
    }

    /// The pickup's items in a line, leaving out what it has none of.
    static func tally(_ tally: Components.Schemas.PickupTally) -> String {
        guard tally.items > 0 else { return "No items yet" }
        let parts: [(number: Int32, words: String)] = [
            (tally.toList, "to list"),
            (tally.listed, "listed"),
            (tally.archived, "put away"),
            (tally.sold, "sold"),
            (tally.returned, "returned"),
        ]
        return parts.filter { $0.number > 0 }.map { "\($0.number) \($0.words)" }.joined(separator: " · ")
    }
}

/// What one item's row shows, from the server's item: its name and code, its photo, its days
/// left, and where a listing of it may still be live.
struct PickupItemContent: Equatable, Identifiable {
    let id: String
    /// The system code: the row's handle for tests, never shown.
    let sku: String
    /// The title; without one, the client code; without either, "Untitled item".
    let name: String
    let code: String?
    let client: ClientReference
    let thumbnailURL: URL?
    /// "$28", when the item has a list price.
    let price: String?
    let daysLeft: DaysLeftTag
    /// "Listed", "To list", "Put away", "Sold", or "Returned Mar 1" (the day it went back).
    let state: String
    /// "Still up on Depop and Poshmark", for a returned item a buyer can still buy.
    let stillUp: String?
    /// True while the item is still with the seller, unsold: it can be given back.
    let canReturn: Bool
    let isReturned: Bool

    init(_ item: ClockItem) {
        self.init(item, now: Date())
    }

    /// `now` and `locale` word the day a returned item went back ("Returned Mar 1").
    init(_ item: ClockItem, now: Date, locale: Locale = .current) {
        id = item.id
        sku = item.sku
        name = ItemName.display(title: item.title, clientCode: item.clientCode)
        code = item.clientCode
        client = ClientReference(item.client)
        thumbnailURL = item.thumbnailUrl.flatMap(URL.init(string:))
        price = item.listPrice.map(PickupFormatting.money)
        daysLeft = DaysLeftTag(item)
        let known = item.state.value1
        state = switch known {
        case .toList: "To list"
        case .listed: "Listed"
        case .archived: "Put away"
        case .sold: "Sold"
        case .returned:
            item.returnedOn.map { "Returned \(PickupDay.label($0, now: now, locale: locale))" } ?? "Returned"
        case nil: item.state.value2 ?? ""
        }
        isReturned = known == .returned
        canReturn = known == .toList || known == .listed || known == .archived
        let live = item.liveOn.map(PickupFormatting.marketplaceName)
        stillUp = isReturned && !live.isEmpty ? "Still up on \(PickupFormatting.list(live))" : nil
    }

    /// The line under the name: the code, the state, and the price, leaving out what is missing.
    var subtitle: String {
        ItemName.line(code == name ? nil : code, state, price)
    }
}

/// How amounts and marketplaces read on the pickups screens.
enum PickupFormatting {
    /// "$12.50" for 1250 cents of USD; whole dollars drop the cents ("$40").
    static func money(_ money: Components.Schemas.Money) -> String {
        let amount = Decimal(money.amountCents) / 100
        let whole = money.amountCents.isMultiple(of: 100)
        return amount.formatted(
            .currency(code: money.currency.rawValue).precision(.fractionLength(whole ? 0 : 2)),
        )
    }

    /// The marketplace's own spelling; one this app does not know shows as sent.
    static func marketplaceName(_ marketplace: Components.Schemas.Marketplace) -> String {
        switch marketplace.value1 {
        case .ebay: "eBay"
        case .depop: "Depop"
        case .poshmark: "Poshmark"
        case .mercari: "Mercari"
        case .vinted: "Vinted"
        case nil: marketplace.value2 ?? ""
        }
    }

    /// "a", "a and b", "a, b, and c".
    static func list(_ parts: [String]) -> String {
        guard parts.count > 2, let last = parts.last else { return parts.joined(separator: " and ") }
        return "\(parts.dropLast().joined(separator: ", ")), and \(last)"
    }
}

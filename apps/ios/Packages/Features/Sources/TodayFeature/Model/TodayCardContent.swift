import DesignSystem
import Foundation
import ListoraAPI

/// Where a card's primary action goes.
public enum TodayDestination: Hashable, Sendable {
    /// The item screen.
    case item(id: String)
    /// The sale's screen.
    case sale(id: String)
    /// The marketplace connections screen.
    case marketplaces
    /// The drafts waiting for review (the Add Item tab).
    case drafts
    /// A client's pickups and their Give back list.
    case pickups(clientID: String)
}

/// What one Today card shows, from the server's card: its icon, how urgent it looks, its facts as
/// chips, and its one action. The words are the server's; dates read in the device's calendar.
struct TodayCardContent: Equatable, Identifiable {
    struct Badge: Equatable {
        let label: String
        let tone: StatusTone
    }

    struct Fact: Equatable, Hashable {
        let text: String
        let systemImage: String
        /// Set for a fact that needs attention (an overdue ship-by date).
        var tone: StatusTone?
    }

    struct Action: Equatable {
        let label: String
        let destination: TodayDestination
    }

    let id: String
    let title: String
    let detail: String?
    let systemImage: String
    let iconTone: StatusTone?
    let thumbnailURL: URL?
    /// "Urgent" or "Soon"; none for a card that can wait.
    let urgency: Badge?
    /// The server's honest status for the card's work (a delist's progress).
    let status: Badge?
    let facts: [Fact]
    /// None for a card this app cannot open.
    let action: Action?

    /// `opensPickups`: whether the app can open a client's pickups; without it a card about a
    /// pickup shows with no button.
    init(_ card: TodayCard, now: Date, calendar: Calendar = .current, opensPickups: Bool = true) {
        id = card.id
        title = card.title
        thumbnailURL = card.item?.thumbnailUrl.flatMap(URL.init(string:))
        urgency = switch card.urgency.value1 {
        case .urgent: Badge(label: "Urgent", tone: .actionNeeded)
        case .high: Badge(label: "Soon", tone: .neutral)
        case .normal, nil: nil
        }
        action = Self.action(card.action, opensPickups: opensPickups)
        let kind = Self.kind(card, now: now, calendar: calendar)
        systemImage = kind.systemImage
        iconTone = kind.iconTone
        status = kind.status
        facts = kind.facts
        // A status that says it already makes the detail a repeat.
        detail = card.detail == kind.status?.label ? nil : card.detail
    }

    /// What a card shows that depends on its kind.
    private struct KindContent {
        var systemImage: String
        var iconTone: StatusTone?
        var status: Badge?
        var facts: [Fact] = []
    }

    /// The kind's own icon, status, and facts; a kind this app does not know has the generic icon.
    private static func kind(_ card: TodayCard, now: Date, calendar: Calendar) -> KindContent {
        switch card.kind.value1 {
        case .ship: ship(card, now: now, calendar: calendar)
        case .delist: delist(card)
        // The server's words say the rest: which marketplace shows it sold, and what to do.
        case .soldUnrecorded: KindContent(systemImage: "questionmark.circle.fill", iconTone: .actionNeeded)
        case .reconnect: reconnect(card)
        // The server's words say the rest: which shop, how long ago, and what to do.
        case .salesUnchecked: KindContent(systemImage: "clock.badge.exclamationmark", iconTone: .actionNeeded)
        case .reviewDrafts: drafts(card, calendar: calendar)
        case .giveBack, .finishListing, .pickupHeadsUp: pickup(card, now: now, calendar: calendar)
        case nil: KindContent(systemImage: "sparkles")
        }
    }

    private static func ship(_ card: TodayCard, now: Date, calendar: Calendar) -> KindContent {
        var content = KindContent(systemImage: "shippingbox.fill")
        if let shipment = card.shipment {
            content.facts.append(shipBy(shipment, now: now, calendar: calendar))
            if let location = shipment.location {
                let text = location.label.map { "\(location.code) · \($0)" } ?? location.code
                content.facts.append(Fact(text: text, systemImage: "archivebox"))
            }
        }
        return content
    }

    private static func delist(_ card: TodayCard) -> KindContent {
        let status = card.delist.map { Badge(label: $0.statusDisplay.label, tone: StatusTone($0.statusDisplay.tone)) }
        return KindContent(systemImage: "tag.slash.fill", iconTone: .actionNeeded, status: status)
    }

    private static func reconnect(_ card: TodayCard) -> KindContent {
        var content = KindContent(systemImage: "link.badge.plus", iconTone: .actionNeeded)
        if let name = card.connection?.displayName {
            content.facts.append(Fact(text: name, systemImage: "person.crop.circle"))
        }
        return content
    }

    private static func drafts(_ card: TodayCard, calendar: Calendar) -> KindContent {
        var content = KindContent(systemImage: "square.and.pencil")
        if let drafts = card.drafts {
            content.facts.append(Fact(
                text: "Oldest from \(day(drafts.oldestCreatedAt, calendar: calendar))",
                systemImage: "calendar",
            ))
        }
        return content
    }

    /// A card about a client's pickup: its client as a chip, and the date its work is due by, as
    /// the seller wrote the pickup day (a calendar day, never shifted by a time zone).
    private static func pickup(_ card: TodayCard, now: Date, calendar: Calendar) -> KindContent {
        let isLate = card.urgency.value1 == .high
        var content = switch card.kind.value1 {
        case .giveBack: KindContent(systemImage: "arrow.uturn.backward", iconTone: .actionNeeded)
        case .finishListing: KindContent(systemImage: "bag", iconTone: isLate ? .actionNeeded : nil)
        default: KindContent(systemImage: "clock")
        }
        guard let pickup = card.pickup else { return content }
        content.facts.append(Fact(text: "Client \(pickup.clientNumber)", systemImage: "person.crop.circle"))
        let fact = switch card.kind.value1 {
        case .giveBack:
            Fact(
                text: "Due back \(calendarDay(pickup.goesBackOn, now: now, calendar: calendar))",
                systemImage: "exclamationmark.circle",
                tone: .actionNeeded,
            )
        case .finishListing:
            Fact(
                text: "Finish by \(calendarDay(pickup.finishListingBy, now: now, calendar: calendar))",
                systemImage: isLate ? "exclamationmark.circle" : "calendar",
                tone: isLate ? .actionNeeded : nil,
            )
        default:
            Fact(
                text: "Goes back \(calendarDay(pickup.goesBackOn, now: now, calendar: calendar))",
                systemImage: "calendar",
            )
        }
        content.facts.append(fact)
        return content
    }

    /// "Mar 1" for the server's calendar day `2027-03-01`, with the year when it is not `now`'s;
    /// the day as sent when it is not one. A calendar day is no moment in time, so it reads the
    /// same in every time zone.
    static func calendarDay(_ day: String, now: Date, calendar: Calendar) -> String {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        guard parts.count == 3,
              let date = utc.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
        else { return day }
        var style = Date.FormatStyle(calendar: utc, timeZone: utc.timeZone).month(.abbreviated).day()
        if parts[0] != calendar.component(.year, from: now) {
            style = style.year()
        }
        return date.formatted(style)
    }

    private static func action(_ action: Components.Schemas.TodayAction, opensPickups: Bool) -> Action? {
        let destination: TodayDestination? = switch action.destination.value1 {
        case .item: action.itemId.map { .item(id: $0) }
        case .sale: action.saleId.map { .sale(id: $0) } ?? action.itemId.map { .item(id: $0) }
        case .marketplaces: .marketplaces
        case .drafts: .drafts
        case .pickups: opensPickups ? action.clientId.map { .pickups(clientID: $0) } : nil
        case nil: action.itemId.map { .item(id: $0) }
        }
        return destination.map { Action(label: action.label, destination: $0) }
    }

    /// "Ship by today", "Ship by tomorrow", "Ship by Fri, Oct 30", "Overdue since Oct 24", or, with
    /// no ship-by date, when it sold.
    static func shipBy(_ shipment: Components.Schemas.TodayShipment, now: Date, calendar: Calendar) -> Fact {
        guard let shipBy = shipment.shipBy else {
            let sold = calendar.isDate(shipment.soldAt, inSameDayAs: now)
                ? "today" : day(shipment.soldAt, calendar: calendar)
            return Fact(text: "Sold \(sold)", systemImage: "calendar")
        }
        return Self.shipBy(shipBy, now: now, calendar: calendar)
    }

    /// The ship-by date as a card and an order's row say it: "Ship by tomorrow", "Overdue since Oct 24".
    static func shipBy(_ shipBy: Date, now: Date, calendar: Calendar) -> Fact {
        if shipBy < now {
            let text = "Overdue since \(day(shipBy, calendar: calendar))"
            return Fact(text: text, systemImage: "exclamationmark.circle", tone: .actionNeeded)
        }
        let text = if calendar.isDate(shipBy, inSameDayAs: now) {
            "Ship by today"
        } else if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
                  calendar.isDate(shipBy, inSameDayAs: tomorrow)
        {
            "Ship by tomorrow"
        } else {
            "Ship by \(day(shipBy, weekday: true, calendar: calendar))"
        }
        return Fact(text: text, systemImage: "calendar")
    }

    /// "Oct 24", or "Fri, Oct 30" with the weekday, in the calendar's time zone.
    static func day(_ date: Date, weekday: Bool = false, calendar: Calendar) -> String {
        var style = Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone).month(.abbreviated).day()
        if weekday {
            style = style.weekday(.abbreviated)
        }
        return date.formatted(style)
    }
}

extension StatusTone {
    /// The design system's tone for a server tone; an unknown tone looks neutral.
    init(_ tone: Components.Schemas.StatusTone) {
        switch tone.value1 {
        case .success: self = .success
        case .inProgress: self = .inProgress
        case .checking: self = .checking
        case .failed: self = .failed
        case .actionNeeded: self = .actionNeeded
        case .neutral, nil: self = .neutral
        }
    }
}

/// How amounts and marketplaces read on the Today screen.
enum TodayFormatting {
    /// "$12.50" for 1250 cents of USD; whole dollars drop the cents ("$40").
    static func money(_ money: Money) -> String {
        let amount = Decimal(money.amountCents) / 100
        let whole = money.amountCents.isMultiple(of: 100)
        return amount.formatted(
            .currency(code: money.currency.rawValue).precision(.fractionLength(whole ? 0 : 2)),
        )
    }

    /// The marketplace's own spelling; an id this app does not know shows as sent.
    static func marketplaceName(_ id: String) -> String {
        switch id {
        case "ebay": "eBay"
        case "depop": "Depop"
        case "poshmark": "Poshmark"
        case "mercari": "Mercari"
        case "vinted": "Vinted"
        default: id
        }
    }
}

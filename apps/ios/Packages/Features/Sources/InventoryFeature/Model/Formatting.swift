import Foundation
import ListoraAPI

/// How amounts and marketplaces read on the inventory and item screens.
enum Formatting {
    /// "$12.50" for 1250 cents of USD.
    static func money(_ money: Money) -> String {
        Self.money(cents: money.amountCents, currency: money.currency.rawValue)
    }

    static func money(cents: Int64, currency: String = "USD") -> String {
        (Decimal(cents) / 100).formatted(.currency(code: currency))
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

    /// "Oct 24, 3:05 PM".
    static func timestamp(_ date: Date) -> String {
        date.formatted(date: .abbreviated, time: .shortened)
    }

    /// A calendar day as the server sends it (`YYYY-MM-DD`), in words: "Dec 3", or "Dec 3, 2026"
    /// for a day in another year than `now`'s. It is a day on the seller's own calendar and no
    /// moment in time, so it is shown as written, never shifted by a time zone; anything that is
    /// not a real day shows as sent.
    static func day(_ day: String, now: Date = Date(), locale: Locale = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let parts = day.split(separator: "-").map { Int($0) }
        guard parts.count == 3, let year = parts[0], let month = parts[1], let date = parts[2],
              let noon = calendar.date(from: DateComponents(year: year, month: month, day: date, hour: 12))
        else { return day }
        // The calendar rolls February 30 over into March; a real day reads back as written.
        let back = calendar.dateComponents([.year, .month, .day], from: noon)
        guard back.year == year, back.month == month, back.day == date else { return day }
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: .gmt).month(.abbreviated).day()
        if year != Calendar.current.component(.year, from: now) {
            style = style.year()
        }
        return noon.formatted(style)
    }

    /// "Returned Dec 3": what an item given back to its client says in place of its status
    /// (docs/features/pickups.md). It is no longer stock, whatever its status.
    /// The day a sale says the item sold, in the seller's own time zone: "Dec 7", or "Dec 7,
    /// 2026" for a day in another year than `now`'s. A sale is a moment in time, so its day is
    /// where the seller is.
    static func soldDay(
        _ soldAt: Date,
        now: Date = Date(),
        locale: Locale = .current,
        timeZone: TimeZone = .current,
    ) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: timeZone).month(.abbreviated).day()
        if calendar.component(.year, from: soldAt) != calendar.component(.year, from: now) {
            style = style.year()
        }
        return soldAt.formatted(style)
    }

    static func returned(on day: String, now: Date = Date(), locale: Locale = .current) -> String {
        "Returned \(Self.day(day, now: now, locale: locale))"
    }

    /// Why an item that went back to its client is not listed, or listed again.
    static let returnedReason = "Returned to its client, so it isn't listed."
}

extension Components.Schemas.Marketplace {
    /// The raw id, known or not.
    var id: String {
        value1?.rawValue ?? value2 ?? ""
    }
}

extension Components.Schemas.ItemStatus {
    /// "Ready to list", "Sold, ending its other listings"; an unknown status shows as sent.
    var label: String {
        switch value1 {
        case .draft: "Draft"
        case .ready: "Ready to list"
        case .listed: "Listed"
        case .soldPendingDelist: "Sold, ending its other listings"
        case .sold: "Sold"
        case .shipped: "Shipped"
        case .archived: "Hidden"
        case nil: value2 ?? ""
        }
    }
}

extension Components.Schemas.KnownItemStatus {
    var label: String {
        Components.Schemas.ItemStatus(value1: self).label
    }
}

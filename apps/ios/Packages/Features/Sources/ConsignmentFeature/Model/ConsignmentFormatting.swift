import Core
import DesignSystem
import Foundation
import ListoraAPI

/// How consignment money reads: amounts, the client's rate, marketplaces, and a line's name.
enum ConsignmentFormatting {
    /// "$12.50" for 1250 cents of USD; "-$3.00" for a return.
    static func money(_ money: Money) -> String {
        Self.money(cents: money.amountCents, currency: money.currency.rawValue)
    }

    static func money(cents: Int64, currency: String = "USD") -> String {
        (Decimal(cents) / 100).formatted(.currency(code: currency))
    }

    /// "40%" for 4000 basis points, "37.5%" for 3750.
    static func rate(basisPoints: Int32) -> String {
        let percent = Decimal(Int(basisPoints)) / 100
        return "\(percent.formatted(.number.precision(.fractionLength(0 ... 2))))%"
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

    /// "1 item", "3 items".
    static func items(_ count: Int32) -> String {
        count == 1 ? "1 item" : "\(count) items"
    }

    /// "November 2026" for `2026-11`; the text as given when it is not a month.
    static func monthTitle(_ month: String) -> String {
        StatementMonth(month)?.title ?? month
    }
}

extension Components.Schemas.Marketplace {
    /// The raw id, known or not.
    var id: String {
        value1?.rawValue ?? value2 ?? ""
    }

    var name: String {
        ConsignmentFormatting.marketplaceName(id)
    }
}

extension ConsignmentLine {
    /// A sale that came back after it was paid out: its amounts are negative.
    var isReturn: Bool {
        kind.value1 == ._return
    }

    /// Still from estimated fees, or from a basis this build does not know: not final.
    var isEstimated: Bool {
        switch basis.value1 {
        case .marketplace, .entered: false
        case .estimated, nil: true
        }
    }

    /// The item's title, or its code without one, as every screen names an item (`ItemName`).
    var name: String {
        ItemName.display(title: title, clientCode: clientCode)
    }

    /// "JR001 · Sold Nov 20 on Depop", "JR001 · Returned Dec 2"; without the code when the name
    /// already is the code.
    func detail(year: Int?) -> String {
        let day = DayText.short(occurredOn, year: year)
        let occurred = isReturn ? "Returned \(day)" : "Sold \(day) on \(marketplace.name)"
        return ItemName.line(name == clientCode ? nil : clientCode, occurred)
    }

    /// The fees and shipping taken off before the split, less the shipping the buyer paid: what
    /// stands between the sale price and what is left to share.
    var deductionCents: Int64 {
        salePrice.amountCents - net.amountCents
    }
}

extension ItemClient {
    /// "Client 1", as the seller tells clients apart.
    var label: String {
        "Client \(number)"
    }

    /// "Client 1 - Jane Roe - JR", the head of the client's own pages.
    var heading: String {
        "\(label) - \(name) - \(codeLetters)"
    }

    /// The client's color in this build's set (`ClientColor`), whatever name the server sent.
    var markColor: ClientColor {
        ClientColor.named(color.value1?.rawValue ?? color.value2, clientNumber: Int(number))
    }
}

extension Components.Schemas.ClientPayoutMethod {
    /// "Venmo @jane", or just "Venmo".
    var text: String {
        [label, handle].compactMap(\.self).joined(separator: " ")
    }
}

extension Components.Schemas.StatementStatus {
    /// Open and payable from this build: an unknown status is shown as closed, with no payout.
    var isOpen: Bool {
        value1 == .open
    }
}

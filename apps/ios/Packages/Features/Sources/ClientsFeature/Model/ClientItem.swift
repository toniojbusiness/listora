import Core
import DesignSystem
import Foundation

/// An item as the clients' screens show it: enough to recognize it, say whose it is, and read
/// its code. The system code (`sku`) is not here: the seller never sees it.
public struct ClientItem: Equatable, Identifiable, Sendable {
    public let id: String
    public let title: String?
    /// The server's status, known or not; see ``statusLabel``.
    public let status: String
    public let priceCents: Int64?
    public let currency: String
    public let thumbnailURL: URL?
    /// The larger photo, for a photo card.
    public let photoURL: URL?
    /// The photo's width over its height; nil when the item has no photo.
    public let photoAspectRatio: CGFloat?
    public let ownership: ItemOwnership
    /// The client the item is sold for; exactly when `ownership` is `client`.
    public let client: ClientReference?
    /// The code the seller sees ("JR044"); only a client's item has one, and not always yet.
    public let code: String?
    /// The day the item went back to its client (`YYYY-MM-DD`), when it did: from then on it is
    /// not stock, whatever its status (docs/features/pickups.md).
    public let returnedOn: String?

    public init(
        id: String,
        title: String? = nil,
        status: String = "ready",
        priceCents: Int64? = nil,
        currency: String = "USD",
        thumbnailURL: URL? = nil,
        photoURL: URL? = nil,
        photoAspectRatio: CGFloat? = nil,
        ownership: ItemOwnership = .unsorted,
        client: ClientReference? = nil,
        code: String? = nil,
        returnedOn: String? = nil,
    ) {
        self.id = id
        self.title = title
        self.status = status
        self.priceCents = priceCents
        self.currency = currency
        self.thumbnailURL = thumbnailURL
        self.photoURL = photoURL
        self.photoAspectRatio = photoAspectRatio
        self.ownership = ownership
        self.client = client
        self.code = code
        self.returnedOn = returnedOn
    }

    /// The item's title; without one, "Untitled item" (`ItemName`). Not its code: every screen
    /// that names an item here shows the code beside the title, as its tag, and a bag item not
    /// reviewed yet read "DW001" twice.
    public var displayTitle: String {
        ItemName.besideCode(title: title)
    }

    /// "$48.00"; nil for an item with no price yet.
    public var priceText: String? {
        priceCents.map { (Decimal($0) / 100).formatted(.currency(code: currency)) }
    }

    /// "Ready to list", "Sold"; a status this build does not know shows as sent. An unsold item
    /// given back to its client says so instead, with the day: "Returned Mar 1".
    public var statusLabel: String {
        if let returned = returnedLabel() {
            return returned
        }
        return switch status {
        case "draft": "Draft"
        case "ready": "Ready to list"
        case "listed": "Listed"
        case "sold_pending_delist": "Sold, delisting"
        case "sold": "Sold"
        case "shipped": "Shipped"
        case "archived": "Archived"
        default: status
        }
    }

    /// "Returned Mar 1", or "Returned Mar 1, 2026" for a day in another year than `now`'s; nil for
    /// an item that was not given back, or that sold. The day is the seller's own calendar day,
    /// shown as written; one that is not a real day shows as sent.
    func returnedLabel(now: Date = Date(), locale: Locale = .current) -> String? {
        guard !isSold, let returnedOn else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let parts = returnedOn.split(separator: "-").map { Int($0) }
        guard parts.count == 3, let year = parts[0], let month = parts[1], let day = parts[2],
              let noon = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)),
              calendar.dateComponents([.year, .month, .day], from: noon)
              == DateComponents(year: year, month: month, day: day)
        else { return "Returned \(returnedOn)" }
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: .gmt).month(.abbreviated).day()
        if year != Calendar.current.component(.year, from: now) {
            style = style.year()
        }
        return "Returned \(noon.formatted(style))"
    }

    /// The item has sold (it may still be coming down elsewhere, or already shipped).
    public var isSold: Bool {
        ["sold_pending_delist", "sold", "shipped"].contains(status)
    }

    /// A client's item that has no code yet: it waits for the seller to give it one.
    public var needsCode: Bool {
        ownership == .client && code == nil
    }

    /// The number in the item's code (44 in JR044), for lining codes up; nil without a code.
    public var codeNumber: Int? {
        code.flatMap { Int($0.drop { !$0.isNumber }) }
    }

    /// How VoiceOver reads the item in a lined-up list: whose, code, title, price, status.
    public var spokenSummary: String {
        var parts: [String] = []
        if let client {
            parts.append("\(client.label), \(client.name)")
        }
        parts.append(code ?? (ownership == .client ? "No code yet" : ""))
        parts.append(displayTitle)
        parts.append(priceText ?? "No price")
        parts.append(statusLabel)
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// Which items a list is of, and so the order the server sends them in (`listItems`' `sort`).
/// "Everyone" is two lists: every client's items, then the seller's own (``EveryoneModel``).
public enum ClientItemsFilter: Hashable, Sendable {
    /// Every client's items: by the client's number, each client's by code.
    case clients
    /// One client's items, by the client's id, in the order of their codes.
    case client(String)
    /// The seller's own items.
    case own
    /// Items not sorted yet.
    case unsorted
}

/// A page of items, with the cursor of the next when there is one.
public struct ClientItemPage: Equatable, Sendable {
    public let items: [ClientItem]
    public let nextCursor: String?

    public init(items: [ClientItem], nextCursor: String? = nil) {
        self.items = items
        self.nextCursor = nextCursor
    }
}

/// Whose a moved item is to be.
public enum ItemDestination: Hashable, Sendable {
    /// A client, by id.
    case client(String)
    /// The seller's own stock.
    case own
}

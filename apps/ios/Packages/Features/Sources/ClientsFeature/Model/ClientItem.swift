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
    }

    /// The item's title; without one its code, the way every screen names an item (`ItemName`).
    public var displayTitle: String {
        ItemName.display(title: title, clientCode: code)
    }

    /// "$48.00"; nil for an item with no price yet.
    public var priceText: String? {
        priceCents.map { (Decimal($0) / 100).formatted(.currency(code: currency)) }
    }

    /// "Ready to list", "Sold"; a status this build does not know shows as sent.
    public var statusLabel: String {
        switch status {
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

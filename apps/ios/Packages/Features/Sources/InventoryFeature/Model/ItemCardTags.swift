import Core
import DesignSystem
import Foundation
import ListoraAPI

/// What another feature is told about an item to add facts to its photo card: the pickup clock
/// reads the pickup's day and says how many days the item has left (docs/features/pickups.md).
public struct ItemCardFacts: Hashable, Sendable {
    public let itemID: String
    /// The pickup the item came in, and its day (`YYYY-MM-DD`); nil for an item with none.
    public let pickupID: String?
    public let pickedUpOn: String?
    /// The day the item went back to its client, when it did.
    public let returnedOn: String?
    /// Sold, shipped, or sold and still being taken down elsewhere.
    public let isSold: Bool
}

/// A fact another feature adds to an item's photo card: a few words, and how loud they are.
public struct ItemCardTag: Hashable, Sendable {
    public enum Emphasis: Sendable {
        /// On the card's own surface: a fact that should not shout ("62 days left").
        case plain
        /// Needs the seller soon ("12 days left").
        case attention
    }

    public let text: String
    public let systemImage: String?
    public let emphasis: Emphasis

    public init(_ text: String, systemImage: String? = nil, emphasis: Emphasis = .plain) {
        self.text = text
        self.systemImage = systemImage
        self.emphasis = emphasis
    }
}

/// One bright tag of a card, in the order the card shows them.
struct CardTag: Equatable, Identifiable {
    let text: String
    var systemImage: String?
    let style: BrightTag.Style

    var id: String {
        text
    }
}

/// The bright tags on an item's photo card (docs/features/clients.md): whose it is, in the
/// client's color; its price; and where it stands. The words carry the meaning; the client's
/// color only groups a client's items.
enum ItemCardTags {
    /// `scope` is the page the card is on: a client's own page does not repeat whose the item
    /// is, and "Everyone" says it for every card. `extra` are another feature's facts (days left).
    static func tags(for item: ItemSummary, in scope: ClientScope, extra: [ItemCardTag] = []) -> [CardTag] {
        var tags: [CardTag] = []
        if let owner = ownerTag(of: item, in: scope) {
            tags.append(owner)
        }
        if let price = item.shownPrice {
            tags.append(CardTag(text: Formatting.money(price), style: .ink))
        }
        tags.append(standing(of: item))
        tags += extra.map { tag in
            CardTag(
                text: tag.text,
                systemImage: tag.systemImage,
                style: tag.emphasis == .attention ? .tone(.actionNeeded) : .plain,
            )
        }
        // A tag is found by its words; two facts that read the same are one.
        var seen: Set<String> = []
        return tags.filter { seen.insert($0.text).inserted }
    }

    /// The client's code in their color; for a client's item without one, the client (where the
    /// page mixes clients) or that it has none yet; for the rest, whose it is where pages mix.
    private static func ownerTag(of item: ItemSummary, in scope: ClientScope) -> CardTag? {
        if let client = item.client {
            let color = ClientColor.named(client.colorName, clientNumber: Int(client.number))
            if let code = item.clientCode {
                return CardTag(text: code, style: .client(color))
            }
            return scope.client == nil
                ? CardTag(text: "Client \(client.number)", style: .client(color))
                : CardTag(text: "No code yet", style: .plain)
        }
        guard scope == .everyone else { return nil }
        switch item.ownership?.value1 {
        case .own: return CardTag(text: ClientScope.own.title, style: .plain)
        case .unsorted: return CardTag(text: ClientScope.unsorted.title, style: .plain)
        case .client, nil: return nil
        }
    }

    /// Sold (confirmed, so in the success tone), returned on its day, or the item's status in
    /// words.
    private static func standing(of item: ItemSummary) -> CardTag {
        if item.isSold {
            return CardTag(text: item.soldLabel(), systemImage: "checkmark", style: .tone(.success))
        }
        return CardTag(
            text: item.standingLabel,
            systemImage: item.isReturned ? "arrow.uturn.backward" : nil,
            style: .plain,
        )
    }
}

extension ItemSummary {
    /// Sold, shipped, or sold and still being taken down elsewhere.
    var isSold: Bool {
        switch status.value1 {
        case .sold, .shipped, .soldPendingDelist: true
        case .draft, .ready, .listed, .archived, nil: false
        }
    }

    /// Given back to its client: no longer stock, whatever its status (docs/features/pickups.md).
    var isReturned: Bool {
        returnedOn != nil
    }

    /// Still for sale, as the page's order has it: a draft, ready, or listed, and not given back.
    var isForSale: Bool {
        switch status.value1 {
        case .draft, .ready, .listed: !isReturned
        case .sold, .shipped, .soldPendingDelist, .archived, nil: false
        }
    }

    /// Where the item stands, in the words every list and card shows: "Returned Dec 3" for one
    /// given back, which is not "Ready to list" however its status reads; "Sold Dec 7" for one
    /// that sold, with the day its sale says; else its status.
    var standingLabel: String {
        if isSold, sale != nil {
            return soldLabel()
        }
        guard !isSold, let returnedOn else { return status.label }
        return Formatting.returned(on: returnedOn)
    }

    /// The price a list shows: what the item sold for once it sold and its sale is recorded,
    /// until then what it is listed at.
    var shownPrice: Components.Schemas.Money? {
        isSold ? sale?.salePrice ?? listPrice : listPrice
    }

    /// A sold item's tag: "Sold Dec 7", with the day its sale says; "Sold" while no sale is
    /// recorded for it.
    func soldLabel(now: Date = Date(), locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        guard let sale else { return "Sold" }
        return "Sold \(Formatting.soldDay(sale.soldAt, now: now, locale: locale, timeZone: timeZone))"
    }

    /// What a feature that tags cards is told about the item.
    var cardFacts: ItemCardFacts {
        ItemCardFacts(
            itemID: id,
            pickupID: pickup?.id,
            pickedUpOn: pickup?.pickedUpOn,
            returnedOn: returnedOn,
            isSold: isSold,
        )
    }

    /// The cover photo's width over its height, for a card that keeps the photo's shape; nil
    /// without a photo or its size.
    var coverAspectRatio: Double? {
        guard let photo = coverPhoto, photo.width > 0, photo.height > 0 else { return nil }
        return Double(photo.width) / Double(photo.height)
    }
}

extension Components.Schemas.ItemClient {
    /// The name of the client's color, known to this build or not.
    var colorName: String? {
        color.value1?.rawValue ?? color.value2
    }
}

/// How a client's page shows the items: a wall of large photo cards, or a plain list of rows for
/// cross-checking. The seller's last choice is kept in `UserDefaults` under ``storageKey``.
enum ClientInventoryLayout: String, CaseIterable, Sendable {
    case wall
    case list

    static let storageKey = "com.listora.client-inventory-layout"
    /// Before the seller picks one.
    static let standard = ClientInventoryLayout.wall

    /// The layout the toggle switches to.
    var other: ClientInventoryLayout {
        switch self {
        case .wall: .list
        case .list: .wall
        }
    }

    /// The toggle's label, which names the layout it switches to.
    var switchTitle: String {
        switch other {
        case .wall: "Show as photo wall"
        case .list: "Show as list"
        }
    }

    var switchSystemImage: String {
        switch other {
        case .wall: "rectangle.grid.2x2"
        case .list: "list.bullet"
        }
    }
}

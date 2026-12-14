import Core
import Foundation

/// A client as the Add Item tab keeps them on this iPhone: enough to name the client, mark their
/// items, and tell the server whose a new item is. Nothing private (no phone, email, or payout
/// details), since it is stored with the drafts.
struct ListingClient: Codable, Equatable, Hashable, Identifiable, Sendable {
    /// The server's id of the client.
    var id: String
    /// The client's number, theirs for good: "Client 1".
    var number: Int
    var name: String
    /// The letters their items' codes start with: "JR" in JR044.
    var codeLetters: String
    /// The name of the client's color (`ClientColor` in DesignSystem).
    var colorName: String?

    /// The client as the shared screens name them.
    var reference: ClientReference {
        ClientReference(id: id, number: number, name: name, codeLetters: codeLetters, colorName: colorName)
    }

    /// How the client reads in a list: "Client 1".
    var label: String {
        reference.label
    }
}

/// The day the seller took a bag of a client's items; the client's 90 days count from it
/// (docs/features/pickups.md).
struct ListingPickup: Codable, Equatable, Hashable, Identifiable, Sendable {
    /// The server's id of the pickup.
    var id: String
    /// The pickup's day in the seller's own calendar, as the server keeps it: "2026-12-12".
    var pickedUpOn: String

    /// The day as a date at noon in this iPhone's calendar, so it reads as the same day in any
    /// time zone; nil for a day that is not one.
    var day: Date? {
        let parts = pickedUpOn.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// A day as the server keeps a pickup's: "2026-12-12", in this iPhone's calendar, which is the
    /// seller's own.
    static func dayString(_ date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// "Picked up Dec 12", with the year when it is not this one.
    func title(now: Date = Date()) -> String {
        guard let day else { return "Picked up \(pickedUpOn)" }
        let sameYear = Calendar.current.component(.year, from: day) == Calendar.current.component(.year, from: now)
        let format = Date.FormatStyle.dateTime.month(.abbreviated).day()
        return "Picked up \(day.formatted(sameYear ? format : format.year()))"
    }
}

/// Whose a new item is: the "Listing for" choice (docs/features/batch.md, "Listing for"). The
/// seller's own, or a client's and the pickup it came in. A draft and a batch each keep the one
/// they were started under, and the upload queue tells the server with the item's creation, where
/// a client's item takes the client's next code.
struct ListingOwner: Codable, Equatable, Hashable, Sendable {
    /// The client; nil for the seller's own stock.
    var client: ListingClient?
    /// The pickup the item came in; only with a client, and nil when the client has none yet.
    var pickup: ListingPickup?

    /// The seller's own stock: no client code, no 90-day clock, no split.
    static let own = ListingOwner()

    static func client(_ client: ListingClient, pickup: ListingPickup? = nil) -> ListingOwner {
        ListingOwner(client: client, pickup: pickup)
    }

    var isOwn: Bool {
        client == nil
    }

    /// "My own", or "Client 1".
    var title: String {
        client?.label ?? "My own"
    }

    /// The line under the title: "Jane Roe · JR · Picked up Dec 12", or what the seller's own
    /// items go without.
    func detail(now: Date = Date()) -> String {
        guard let client else { return "No code, no 90-day clock" }
        return ItemName.line(client.name, client.codeLetters, pickup?.title(now: now) ?? "No pickup")
    }
}

/// Whose the server says an item is, as its answers carry it.
struct ServerOwner: Equatable, Sendable {
    /// `own`, `client`, `unsorted`, or a kind added after this build.
    var ownership: String?
    var clientID: String?
    var pickupID: String?

    /// Whether the server's item is `owner`'s, in its pickup.
    func matches(_ owner: ListingOwner) -> Bool {
        guard let client = owner.client else { return ownership == "own" }
        return ownership == "client" && clientID == client.id && pickupID == owner.pickup?.id
    }
}

/// A server item the upload queue created or moved: its id, its codes, and whose it is.
struct CreatedItem: Equatable, Sendable {
    var id: String
    /// The system code, for machine work; never shown.
    var sku: String
    /// The code the seller sees, when the item is a client's.
    var clientCode: String?
    var owner: ServerOwner
}

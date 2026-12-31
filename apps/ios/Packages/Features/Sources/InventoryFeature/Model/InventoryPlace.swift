import Core
import Foundation

/// What she was looking at in the Inventory tab, kept on the device so it is there again after
/// the system ended the app in the background (docs/features/inventory.md, "A long list"): the
/// search and the filters, and how far down the list she was. The order is kept beside it, under
/// a key of its own (``ItemSort/storageKey``).
struct InventoryPlace: Codable, Equatable {
    /// The item at the top of the screen, and where it stood.
    struct Row: Codable, Equatable {
        var itemID: String
        /// How many items were above it: where to look when the item itself is gone.
        var index: Int
        /// How far its top was under the top of the list, in points; negative when it was cut off.
        var top: Double
        var height: Double
        /// How many items a row of the grid held, and which of them this was; 1 and 0 in the list.
        var columns: Int
        var column: Int
    }

    /// Whose items, as kept: a client by their id, number, letters, and color, never their name.
    private struct Owner: Codable, Equatable {
        var kind: String
        var clientID: String?
        var number: Int?
        var letters: String?
        var color: String?
    }

    static let storageKey = "com.listora.inventory-place"

    private var search: String
    private var filter: String
    private var marketplace: String?
    private var brand: String?
    private var owner: Owner?
    private var sort: String
    /// Nil at the top of the list.
    var row: Row?

    init(query: InventoryQuery, row: Row? = nil) {
        search = query.search
        filter = query.filter.rawValue
        marketplace = query.marketplace?.rawValue
        brand = query.brand
        owner = query.owner.map(Self.keeping)
        sort = query.sort.rawValue
        self.row = row
    }

    /// The search, filters, and order kept. A word this build does not know is left out.
    var query: InventoryQuery {
        InventoryQuery(
            search: search,
            filter: InventoryFilter(rawValue: filter) ?? .all,
            marketplace: marketplace.flatMap(KnownMarketplace.init(rawValue:)),
            brand: brand,
            owner: owner.flatMap(Self.owner),
            sort: ItemSort(rawValue: sort) ?? .standard,
        )
    }

    /// Whether two queries ask for the same list: the same words, filters, and order, whatever
    /// else was read of the chosen client since.
    static func isSameList(_ one: InventoryQuery, _ other: InventoryQuery) -> Bool {
        var (one, other) = (one, other)
        guard one.owner?.clientID == other.owner?.clientID else { return false }
        if one.owner?.client != nil {
            (one.owner, other.owner) = (nil, nil)
        }
        return one == other
    }

    private static func keeping(_ owner: InventoryOwner) -> Owner {
        switch owner {
        case let .client(client):
            Owner(
                kind: "client",
                clientID: client.id,
                number: client.number,
                letters: client.codeLetters,
                color: client.colorName,
            )
        case .anyClient: Owner(kind: "clients")
        case .own: Owner(kind: "own")
        case .unsorted: Owner(kind: "unsorted")
        }
    }

    private static func owner(_ kept: Owner) -> InventoryOwner? {
        switch kept.kind {
        case "client":
            guard let id = kept.clientID, let number = kept.number else { return nil }
            // The name comes with the clients, which the list reads each time it appears.
            return .client(ClientReference(
                id: id,
                number: number,
                name: "",
                codeLetters: kept.letters ?? "",
                colorName: kept.color,
            ))
        case "clients": return .anyClient
        case "own": return .own
        case "unsorted": return .unsorted
        default: return nil
        }
    }

    static func load(from defaults: UserDefaults) -> InventoryPlace? {
        defaults.data(forKey: storageKey).flatMap { try? JSONDecoder().decode(InventoryPlace.self, from: $0) }
    }

    func save(to defaults: UserDefaults) {
        defaults.set(try? JSONEncoder().encode(self), forKey: Self.storageKey)
    }
}

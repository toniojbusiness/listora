/// Whose an inventory item is. An item from before clients existed is `unsorted` until the
/// seller moves it; a new item is always the seller's `own` or a `client`'s.
public enum ItemOwnership: String, CaseIterable, Sendable {
    /// Not yet said: it waits in "To sort".
    case unsorted
    /// The seller's own stock: no client code, no 90-day clock, no split.
    case own
    /// Sold for a client.
    case client
}

/// A client as the app's shell and the sections of a client's page need them: enough to name the
/// client and mark their items, and nothing private (no phone, email, or payout details, which
/// stay in the Clients feature). The Clients feature makes one from the server's client.
public struct ClientReference: Hashable, Identifiable, Sendable {
    /// The server's id of the client.
    public let id: String
    /// The client's number, theirs for good and never reused: "Client 1".
    public let number: Int
    public let name: String
    /// The letters their items' codes start with: "JR" in JR044.
    public let codeLetters: String
    /// The name of the client's color, one of the design system's client colors (`ClientColor`
    /// in DesignSystem, which also knows what to show for a name it does not have).
    public let colorName: String?

    public init(id: String, number: Int, name: String, codeLetters: String, colorName: String?) {
        self.id = id
        self.number = number
        self.name = name
        self.codeLetters = codeLetters
        self.colorName = colorName
    }

    /// How the client reads in a list, where the seller tells clients apart by number: "Client 1".
    public var label: String {
        "Client \(number)"
    }

    /// The head of the client's own page, where the name shows: "Client 1 - Jane Roe - JR".
    public var heading: String {
        "\(label) - \(name) - \(codeLetters)"
    }
}

/// Whose items a screen is about: one client's, the seller's own, all of them together, or the
/// ones not yet sorted. The side list's rows, and what a section of a client's page is asked for.
public enum ClientScope: Hashable, Sendable {
    /// Every client's items and the seller's own, lined up together for cross-checking.
    case everyone
    case client(ClientReference)
    /// The seller's own items.
    case own
    /// Items from before clients existed, until each is moved to a client or to the seller's own.
    case unsorted

    /// The row's words in the side list.
    public var title: String {
        switch self {
        case .everyone: "Everyone"
        case let .client(client): client.label
        case .own: "My own"
        case .unsorted: "To sort"
        }
    }

    /// The head of the scope's page: a client's shows their name and letters.
    public var heading: String {
        switch self {
        case let .client(client): client.heading
        case .everyone, .own, .unsorted: title
        }
    }

    /// The client, when the scope is one client's.
    public var client: ClientReference? {
        if case let .client(client) = self {
            client
        } else {
            nil
        }
    }

    /// The ownership the scope's items have; nil for `everyone`, which mixes them.
    public var ownership: ItemOwnership? {
        switch self {
        case .everyone: nil
        case .client: .client
        case .own: .own
        case .unsorted: .unsorted
        }
    }

    /// A stable name for the scope: an accessibility identifier, a saved selection.
    public var key: String {
        switch self {
        case .everyone: "everyone"
        case let .client(client): "client-\(client.id)"
        case .own: "own"
        case .unsorted: "unsorted"
        }
    }
}

import Core
import ListoraAPI

/// Whose items a list shows (docs/features/clients.md): one client's, every client's, the
/// seller's own, or the ones not sorted yet. The Inventory tab's filter menu picks one, and a
/// client's page shows its scope's. The server filters (`listItems`' `ownership` and `clientId`),
/// so it covers every item, not only the pages loaded.
enum InventoryOwner: Hashable, Sendable {
    case client(ClientReference)
    /// Every client's items together, none of the seller's own.
    case anyClient
    /// The seller's own items.
    case own
    /// Items from before clients existed, until each is moved.
    case unsorted

    /// The owner a scope's page shows; nil for `everyone`, which mixes them.
    init?(_ scope: ClientScope) {
        switch scope {
        case .everyone: return nil
        case let .client(client): self = .client(client)
        case .own: self = .own
        case .unsorted: self = .unsorted
        }
    }

    /// The filter's name in the menu and on its chip: a client reads by number, as in every list.
    var title: String {
        switch self {
        case let .client(client): client.label
        case .anyClient: "Clients' items"
        case .own: "My own"
        case .unsorted: "To sort"
        }
    }

    /// `listItems`' `ownership`.
    var ownership: Components.Schemas.KnownItemOwnership {
        switch self {
        case .client, .anyClient: .client
        case .own: .own
        case .unsorted: .unsorted
        }
    }

    /// `listItems`' `clientId`: only for one client.
    var clientID: String? {
        if case let .client(client) = self {
            client.id
        } else {
            nil
        }
    }

    /// The one client, when the filter is theirs.
    var client: ClientReference? {
        if case let .client(client) = self {
            client
        } else {
            nil
        }
    }
}

extension ClientReference {
    /// The client as the lists need them, from the server's client. Nothing private comes along:
    /// no phone, email, or payout details.
    init(_ client: Components.Schemas.Client) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.value1?.rawValue ?? client.color.value2,
        )
    }
}

extension ClientScope {
    /// The order a scope's items come in: everyone's lined up by client and code for
    /// cross-checking, a client's by code, the rest newest first.
    var itemSort: ItemSort {
        switch self {
        case .everyone: .client
        case .client: .clientCode
        case .own, .unsorted: .addedNewest
        }
    }
}

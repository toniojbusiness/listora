import Core
import Foundation
import Observation

/// "Everyone": every client's items and the seller's own, lined up together for cross-checking.
/// One group per client, by number, each client's items by code with the ones still without a
/// code first (they need the seller, and lead the client's own list and Check codes too), then
/// the seller's own. The server sorts: every client's items are one list by client and code
/// (`listItems` sorted by `client`, the uncoded ones at each client's end), cut into the
/// clients' groups here, where the uncoded ones are brought up; the seller's own are a second
/// list.
@MainActor
@Observable
public final class EveryoneModel {
    /// One client's items, or the seller's own.
    public struct Group: Identifiable {
        /// `.client` or `.own`.
        public let scope: ClientScope
        /// The group's items: a client's without a code first, then by code; the seller's own
        /// in the server's order.
        public let items: [ClientItem]
        /// Where the list the group is cut from stands.
        public let phase: ClientItemsModel.Phase

        public var id: String {
            scope.key
        }
    }

    /// Every client's items, by client and code.
    public let clientItems: ClientItemsModel
    /// The seller's own items, newest first.
    public let ownItems: ClientItemsModel

    private let directory: ClientDirectoryModel

    public init(directory: ClientDirectoryModel, service: any ClientsService) {
        self.directory = directory
        clientItems = ClientItemsModel(filter: .clients, service: service)
        ownItems = ClientItemsModel(filter: .own, service: service)
    }

    /// The groups as the clients and the items are now: each client by number, also one with no
    /// items yet, then the seller's own. A client whose items were read before the clients were
    /// (added a moment ago, on another device) has a group all the same, under the name their
    /// items carry.
    public var groups: [Group] {
        let items = Dictionary(grouping: clientItems.items) { $0.client?.id ?? "" }
        var clients = Dictionary(
            clientItems.items.compactMap(\.client).map { ($0.id, $0) },
        ) { first, _ in first }
        for client in directory.clients {
            clients[client.id] = client.reference
        }
        return clients.values.sorted { $0.number < $1.number }.map { client in
            // The server's own order, as on the client's page: what is for sale by code, then
            // what sold, the newest sale first, then what was given back. Lining a group up by
            // code here would put a sold item back among the ones for sale (Check codes does
            // that on purpose: it is one client's codes in order, sold or not).
            Group(scope: .client(client), items: items[client.id] ?? [], phase: clientItems.phase)
        } + [Group(scope: .own, items: ownItems.items, phase: ownItems.phase)]
    }

    /// Reads both lists from their start, the clients' first, so the top of the page fills in
    /// first.
    public func load() async {
        await clientItems.load()
        await ownItems.load()
    }

    /// Why a list could not be read, safe to show; nil when both were.
    public var failure: String? {
        for list in [clientItems, ownItems] {
            if case let .failed(message) = list.phase {
                return message
            }
        }
        return nil
    }

    /// True when there are more clients' items than a list reads, so the last ones are not shown.
    public var isCutShort: Bool {
        clientItems.isCutShort
    }

    /// What a group's heading says of its items: a client's two numbers in the server's words
    /// ("8 for sale, 4 sold"), and for the seller's own how many there are.
    public func itemsText(of group: Group) -> String {
        if case let .client(reference) = group.scope, let note = directory.client(id: reference.id)?.itemsNote {
            return note
        }
        return group.items.count == 1 ? "1 item" : "\(group.items.count) items"
    }

    /// Every item read so far.
    public var itemCount: Int {
        clientItems.items.count + ownItems.items.count
    }
}

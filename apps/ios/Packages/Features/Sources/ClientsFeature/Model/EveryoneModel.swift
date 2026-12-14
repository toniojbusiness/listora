import Core
import Foundation
import Observation

/// "Everyone": every client's items and the seller's own, lined up together for cross-checking.
/// One group per client, by number, then the seller's own; each group is that scope's whole list.
@MainActor
@Observable
public final class EveryoneModel {
    /// One client's items, or the seller's own.
    public struct Group: Identifiable {
        /// `.client` or `.own`.
        public let scope: ClientScope
        public let list: ClientItemsModel

        public var id: String {
            scope.key
        }
    }

    public private(set) var groups: [Group] = []

    private let directory: ClientDirectoryModel
    private let service: any ClientsService

    public init(directory: ClientDirectoryModel, service: any ClientsService) {
        self.directory = directory
        self.service = service
        follow()
    }

    /// Follows the clients as they are now: a new client gets a group, one who is gone loses
    /// theirs, and a client who was edited keeps their list under their new name or color.
    public func follow() {
        let lists = Dictionary(groups.map { ($0.id, $0.list) }) { first, _ in first }
        let scopes = directory.clients.map { ClientScope.client($0.reference) } + [.own]
        groups = scopes.map { scope in
            let filter: ClientItemsFilter = scope.client.map { .client($0.id) } ?? .own
            return Group(scope: scope, list: lists[scope.key] ?? ClientItemsModel(filter: filter, service: service))
        }
    }

    /// Reads every group, the first client first, so the top of the page fills in first.
    public func load() async {
        follow()
        for group in groups {
            await group.list.load()
        }
    }

    /// Every item read so far.
    public var itemCount: Int {
        groups.reduce(0) { $0 + $1.list.items.count }
    }
}

import APIClient
import Core
import Foundation
import ListoraAPI
import Observation

/// "Post all of Client 1's ready items to...": a shortcut into List all for one client and one
/// marketplace (docs/features/inventory.md). It reads every item of the client that is for sale
/// (reviewed, not sold or put away), shows per marketplace how many of them are not there yet,
/// and once the seller picks one, hands exactly those items to the same ``BulkActionModel`` that
/// Inventory's List all runs. So nothing here writes to a marketplace on its own: each item goes
/// through the item screen's calls, at the same pace, with its own outcome, and no other
/// client's item is ever read or sent.
@MainActor
@Observable
final class ClientPostingModel: Identifiable {
    enum Phase: Equatable {
        case loading
        case choosing
        /// The client's items or the connections could not be read; `message` is safe to show.
        case failed(message: String)
    }

    /// One marketplace to post on, as the sheet offers it.
    struct Site: Identifiable, Equatable, Sendable {
        let id: String
        let name: String
        /// How Listora lists there, or why it can't (not connected, or read only).
        let detail: String
        let isAvailable: Bool
        let isAssisted: Bool
        /// How many of the client's items would go up: for sale and not on it yet.
        let toPost: Int
        /// How many are there already (listed, or ended there: relisting is its own action).
        let alreadyThere: Int

        /// Whether picking it would post anything.
        var canPost: Bool {
            isAvailable && toPost > 0
        }
    }

    let client: ClientReference
    private(set) var phase = Phase.loading
    /// The client's items for sale, in code order.
    private(set) var items: [ItemSummary] = []
    private(set) var sites: [Site] = []
    /// The one marketplace picked: she posts to one site at a time.
    private(set) var chosen: String?
    /// The List all run, once started; its sheet takes over from the choice.
    private(set) var bulk: BulkActionModel?
    /// Between Post and the run starting, while the connections are read once more.
    private(set) var isStarting = false

    private let service: any InventoryService
    private let makeBulkAction: @MainActor ([ItemSummary]) -> BulkActionModel

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(
        client: ClientReference,
        service: any InventoryService,
        makeBulkAction: @escaping @MainActor ([ItemSummary]) -> BulkActionModel,
    ) {
        self.client = client
        self.service = service
        self.makeBulkAction = makeBulkAction
    }

    /// The item statuses that are for sale and reviewed: a draft is not ready, and a sold or
    /// archived item is not posted anywhere. An item given back to its client is not stock, so
    /// the server answers it under neither status (docs/features/pickups.md); one given back
    /// since is left out here too.
    static let forSale: [InventoryFilter] = [.ready, .listed]

    /// Reads the client's items for sale, every page, and where they can go.
    func load() async {
        phase = .loading
        do {
            var read: [ItemSummary] = []
            for filter in Self.forSale {
                try await read.append(contentsOf: allItems(filter))
            }
            let connections = try await service.connections()
            items = read
            sites = BulkActionModel.destinations(for: connections).map { destination in
                let there = read.count { $0.isOn(destination.id) }
                return Site(
                    id: destination.id,
                    name: destination.name,
                    detail: destination.detail,
                    isAvailable: destination.isAvailable,
                    isAssisted: destination.isAssisted,
                    toPost: read.count - there,
                    alreadyThere: there,
                )
            }
            if let chosen, sites.first(where: { $0.id == chosen })?.canPost != true {
                self.chosen = nil
            }
            phase = .choosing
        } catch {
            phase = .failed(message: error.message)
        }
    }

    /// Every page of the client's items in one status group, in code order.
    private func allItems(_ filter: InventoryFilter) async throws(APIFailure) -> [ItemSummary] {
        let query = InventoryQuery(filter: filter, owner: .client(client), sort: .clientCode)
        var read: [ItemSummary] = []
        var seen: Set<String> = []
        var cursor: String?
        repeat {
            let page = try await service.items(query, cursor: cursor)
            read += page.items.filter { !$0.isReturned && seen.insert($0.id).inserted }
            // A cursor answered twice would never end; the server never does, so stop if it did.
            cursor = page.nextCursor == cursor ? nil : page.nextCursor
        } while cursor != nil
        return read
    }

    /// Picks the marketplace to post on; one that would post nothing can't be picked.
    func choose(_ siteID: String) {
        guard sites.first(where: { $0.id == siteID })?.canPost == true else { return }
        chosen = siteID
    }

    var chosenSite: Site? {
        sites.first { $0.id == chosen }
    }

    /// The items that go up on a marketplace: the client's items for sale that are not on it.
    func itemsToPost(on siteID: String) -> [ItemSummary] {
        items.filter { !$0.isOn(siteID) }
    }

    /// Starts List all for the picked marketplace over the items not on it yet. The run reads
    /// the connections itself first, so an account made read only since the choice is refused,
    /// and its sheet opens already running: the choice of where was made here.
    func start() async {
        guard bulk == nil, !isStarting, let site = chosenSite, site.canPost else { return }
        isStarting = true
        defer { isStarting = false }
        let run = makeBulkAction(itemsToPost(on: site.id))
        await run.prepare()
        bulk = run
        await run.run(.list(marketplaces: [site.id]))
    }
}

extension ItemSummary {
    /// Whether the item has a listing on the marketplace that List all would leave as it is: any
    /// listing there but a draft (a draft is still to be posted, or to be sent again).
    func isOn(_ marketplace: String) -> Bool {
        listings.contains { $0.marketplace.id == marketplace && $0.status.value1 != .draft }
    }
}

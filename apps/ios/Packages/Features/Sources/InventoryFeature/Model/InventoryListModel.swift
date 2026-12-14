import APIClient
import Core
import Foundation
import ListoraAPI
import Observation

/// The Inventory tab: the seller's items, newest first or in the seller's chosen order, with search
/// and filters. Every load reads the server, so an item saved a moment ago is in the list the next
/// time it appears. The order is remembered (``ItemSort/storageKey``) for the next launch.
@MainActor
@Observable
final class InventoryListModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// No session: nothing is asked of the server until the seller signs in.
        case signedOut
        /// The list could not be loaded; `message` is safe to show.
        case failed(message: String)
    }

    /// Changing it reloads the list (the view's `task(id:)`); a new order is remembered, except
    /// on a client's page, whose order is its scope's.
    var query = InventoryQuery() {
        didSet {
            if query.sort != oldValue.sort, scope == nil {
                defaults.set(query.sort.rawValue, forKey: ItemSort.storageKey)
            }
        }
    }

    /// The scope whose items the list is held to (a client's page); nil for the Inventory tab,
    /// which shows everyone's until the seller filters.
    let scope: ClientScope?
    /// The account's clients, by number, for the filter menu; empty until read, or with none.
    private(set) var clients: [ClientReference] = []

    private(set) var items: [ItemSummary] = []
    private(set) var phase: Phase = .loading
    /// Set while the items shown are the copy saved on this device, with no connection.
    private(set) var savedCopy: SavedCopy?
    private(set) var isLoadingMore = false
    /// Every brand seen in the list, for the brand filter.
    private(set) var brands: [String] = []
    /// Select mode: taps choose items for a change to all of them at once.
    private(set) var isSelecting = false
    /// The chosen items' ids.
    private(set) var selection: Set<String> = []
    private var nextCursor: String?
    private let service: any InventoryService
    private let isSignedIn: @MainActor () -> Bool
    private let defaults: UserDefaults

    /// `scope` holds the list to one scope's items, in that scope's order (a client's page).
    init(
        service: any InventoryService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        defaults: UserDefaults = .standard,
        scope: ClientScope? = nil,
    ) {
        self.service = service
        self.isSignedIn = isSignedIn
        self.defaults = defaults
        self.scope = scope
        if let scope {
            query.owner = InventoryOwner(scope)
            query.sort = scope.itemSort
        } else {
            query.sort = defaults.string(forKey: ItemSort.storageKey).flatMap(ItemSort.init(rawValue:)) ?? .standard
        }
    }

    /// A filter or search narrows the list (the order is not a filter).
    var isFiltered: Bool {
        query != query.unfiltered
    }

    /// A search, marketplace, brand, or owner narrows the list (shown as chips with Clear).
    var hasMenuFilters: Bool {
        !query.search.isEmpty || query.marketplace != nil || query.brand != nil || query.owner != nil
    }

    var hasMore: Bool {
        nextCursor != nil
    }

    /// Loads the first page for the current query. Keeps the old rows on screen while it loads.
    func load() async {
        guard isSignedIn() else {
            items = []
            nextCursor = nil
            phase = .signedOut
            return
        }
        let query = query
        if items.isEmpty {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved { try await service.items(query, cursor: nil) }
            let page = read.value
            guard query == self.query else { return }
            savedCopy = SavedCopy(savedAt: read.savedAt)
            items = page.items
            nextCursor = page.nextCursor
            remember(brandsOf: page.items)
            selection.formIntersection(page.items.map(\.id))
            phase = .loaded
        } catch {
            guard query == self.query else { return }
            phase = error.isUnauthenticated ? .signedOut : .failed(message: error.message)
        }
    }

    /// The next page, when the last row appears.
    func loadMore() async {
        guard let cursor = nextCursor, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let query = query
        do {
            let page = try await OfflineRead.saved { try await service.items(query, cursor: cursor) }.value
            guard query == self.query else { return }
            // A set, so the 40th page of a 2,000-item inventory is not checked row by row.
            let shown = Set(items.map(\.id))
            items += page.items.filter { !shown.contains($0.id) }
            nextCursor = page.nextCursor
            remember(brandsOf: page.items)
        } catch {
            // The rows already shown stay; scrolling to the end again tries once more.
        }
    }

    /// Every filter and the search, keeping the order.
    func clearFilters() {
        query = query.unfiltered
    }

    /// Reads the clients the filter menu offers, each time the list appears. A failed read keeps
    /// the last ones: the filter is a convenience. A client's page needs none, and signed out
    /// nothing is asked.
    func loadClients() async {
        guard scope == nil, isSignedIn(),
              let read = try? await OfflineRead.saved({ try await service.clients() }).value
        else { return }
        clients = read
        // A filter on a client whose number, letters, or color changed since shows the new ones.
        if let chosen = query.owner?.client, let current = read.first(where: { $0.id == chosen.id }),
           current != chosen
        {
            query.owner = .client(current)
        }
    }

    /// The chosen items, in the list's order.
    var selectedItems: [ItemSummary] {
        items.filter { selection.contains($0.id) }
    }

    var allSelected: Bool {
        !items.isEmpty && items.allSatisfy { selection.contains($0.id) }
    }

    /// Not from a saved copy: every change to the chosen items needs the server.
    func startSelecting(with itemID: String? = nil) {
        guard savedCopy == nil else { return }
        isSelecting = true
        selection = itemID.map { [$0] } ?? []
    }

    func stopSelecting() {
        isSelecting = false
        selection = []
    }

    func toggle(_ itemID: String) {
        if selection.contains(itemID) {
            selection.remove(itemID)
        } else {
            selection.insert(itemID)
        }
    }

    /// Every item loaded so far, or none once they all are.
    func toggleAll() {
        selection = allSelected ? [] : Set(items.map(\.id))
    }

    private func remember(brandsOf items: [ItemSummary]) {
        let seen = Set(brands.map { $0.lowercased() })
        let new = items.compactMap(\.brand).filter { !$0.isEmpty && !seen.contains($0.lowercased()) }
        guard !new.isEmpty else { return }
        var unique: [String] = []
        for brand in new where !unique.contains(where: { $0.lowercased() == brand.lowercased() }) {
            unique.append(brand)
        }
        brands = (brands + unique).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }
}

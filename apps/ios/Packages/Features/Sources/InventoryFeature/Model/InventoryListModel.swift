import APIClient
import Core
import Foundation
import ListoraAPI
import Observation

/// The Inventory tab: the seller's items, newest first or in the seller's chosen order, with search
/// and filters. The order is remembered (``ItemSort/storageKey``) for the next launch.
///
/// The list is read a page at a time as she scrolls, and what is loaded stays loaded: coming
/// back to the list, or a change made meanwhile, reads again only the top of the list (what is
/// new, and how many there are in all) and the parts on screen, each put back in its place, so
/// her place in a list of several hundred is kept (docs/features/inventory.md, "A long list").
/// A part she is not looking at is read again when she scrolls to it.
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

    /// A row this close to the end of what is loaded starts the next page, so it is there
    /// before she reaches the end.
    static let loadAheadRows = 20

    /// Changing it loads the list anew (the view's `task(id:)`); a new order is remembered,
    /// except on a client's page, whose order is its scope's.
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

    /// Every item loaded so far, in the list's order.
    private(set) var items: [ItemSummary] = []
    /// How many items the filters and the search leave in all, as the server last said; nil
    /// until it has (a copy saved before it did has none).
    private(set) var total: Int?
    private(set) var phase: Phase = .loading
    /// Set while the items shown are a copy from before the connection was lost.
    private(set) var savedCopy: SavedCopy?
    private(set) var isLoadingMore = false
    /// Every brand seen in the list, for the brand filter.
    private(set) var brands: [String] = []
    /// Select mode: taps choose items for a change to all of them at once.
    private(set) var isSelecting = false
    /// The chosen items' ids.
    private(set) var selection: Set<String> = []

    /// The list as it was read, in its order: one part to each page, which a later read of
    /// the same stretch replaces.
    private var parts: [Part] = []
    /// The query `parts` were read for; nil until a first page has loaded.
    private var loadedQuery: InventoryQuery?
    /// Counts up each time something may have changed on the server. A part read before that
    /// is read again once it is on screen.
    private var revision = 0
    /// Counts the reads, so that of two parts holding one item the later read is known.
    private var reads = 0
    /// Counts up when the list is replaced; a read started before that is dropped.
    private var epoch = 0
    /// The rows on screen, by item id.
    private var onScreen: Set<String> = []
    /// Where each loaded item is: its part, and its place in ``items``.
    private var places: [String: Place] = [:]
    private let service: any InventoryService
    private let isSignedIn: @MainActor () -> Bool
    private let defaults: UserDefaults
    private let now: @MainActor () -> Date

    /// `scope` holds the list to one scope's items, in that scope's order (a client's page).
    init(
        service: any InventoryService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        defaults: UserDefaults = .standard,
        scope: ClientScope? = nil,
        now: @escaping @MainActor () -> Date = { Date() },
    ) {
        self.service = service
        self.isSignedIn = isSignedIn
        self.defaults = defaults
        self.scope = scope
        self.now = now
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
        parts.last?.until != nil
    }

    /// "120 of 456 items" while there are more to scroll to, "456 items" once they are all
    /// loaded; nil with nothing to count, or while the server has not said how many there are.
    var countLabel: String? {
        guard !items.isEmpty else { return nil }
        guard hasMore else { return items.count == 1 ? "1 item" : "\(items.count) items" }
        // A total read before the rows under it were is never less than what is loaded.
        return total.map { "\(items.count) of \(max($0, items.count)) items" }
    }

    /// Reads the list for the current query. The first time, and after the query changed, that
    /// is its first page, and the old rows stay on screen while it loads. With this query's
    /// rows already loaded it is ``refresh()``: nothing she has loaded is dropped.
    func load() async {
        guard isSignedIn() else {
            clear()
            phase = .signedOut
            return
        }
        if loadedQuery == query, !parts.isEmpty {
            await refresh()
        } else {
            await loadFirst()
        }
    }

    /// Something may have changed on the server (she came back to the list, made a change, or
    /// her shops were checked): reads again the parts on screen, each in its place, and the top
    /// of the list for what is new and how many there are. Every other part is read again
    /// when she scrolls to it.
    func refresh() async {
        guard loadedQuery == query, !parts.isEmpty else { return }
        revision += 1
        let showing = Set(onScreen.compactMap { places[$0]?.part }).union([0])
        await withTaskGroup(of: Void.self) { group in
            for index in showing.sorted() {
                group.addTask { await self.readAgain(part: index) }
            }
        }
    }

    /// A row came on screen. Its part is read again when something may have changed since it
    /// was read, and the next page is read when the row is among the last loaded.
    func rowAppeared(_ itemID: String) async {
        onScreen.insert(itemID)
        if let place = places[itemID], parts[place.part].revision < revision {
            await readAgain(part: place.part)
        }
        if isNearEnd(itemID) {
            await loadMore()
        }
    }

    func rowDisappeared(_ itemID: String) {
        onScreen.remove(itemID)
    }

    /// The next page, and the one after while a row on screen is still among the last loaded
    /// (a fast scroll).
    func loadMore() async {
        guard !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        repeat {
            guard await readNextPart() else { return }
        } while onScreen.contains(where: isNearEnd)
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
}

/// Reading the list: its first page, the next one, and a part again.
extension InventoryListModel {
    /// A stretch of the list as one read answered it.
    private struct Part {
        /// The place it starts after, the cursor it was read with; nil at the top of the list.
        let after: String?
        /// The place it ends at, the `nextCursor` of its read; nil when the list ended in it.
        var until: String?
        var items: [ItemSummary]
        /// The model's ``revision`` when it was read.
        var revision: Int
        /// Its turn among the reads: of two parts with one item, the later read is right.
        var read: Int
        /// When the server answered it.
        var readAt: Date
        var isReading = false
    }

    /// Where a loaded item is.
    private struct Place {
        var part: Int
        var row: Int
    }

    /// How many pages a part is read in at most, when it grew past one since it was read.
    private static let maxReadsOfAPart = 10

    private func clear() {
        epoch += 1
        parts = []
        loadedQuery = nil
        total = nil
        savedCopy = nil
        rebuild()
    }

    private func nextRead() -> Int {
        reads += 1
        return reads
    }

    /// The first page for the current query, in place of everything loaded.
    private func loadFirst() async {
        let query = query
        if items.isEmpty {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved {
                try await service.items(query, page: ItemPageRequest(includesTotal: true))
            }
            guard query == self.query else { return }
            let page = read.value
            epoch += 1
            savedCopy = SavedCopy(savedAt: read.savedAt)
            parts = [Part(
                after: nil,
                until: page.nextCursor,
                items: Self.unique(page.items),
                revision: revision,
                read: nextRead(),
                readAt: read.savedAt ?? now(),
            )]
            loadedQuery = query
            total = page.total
            rebuild()
            phase = .loaded
        } catch {
            guard query == self.query else { return }
            phase = error.isUnauthenticated ? .signedOut : .failed(message: error.message)
        }
    }

    /// The page after the last part; false when there is none, or it could not be read (the
    /// rows already shown stay, and scrolling to the end again tries once more).
    private func readNextPart() async -> Bool {
        guard let query = loadedQuery, query == self.query, let cursor = parts.last?.until else { return false }
        let epoch = epoch
        guard let read = try? await OfflineRead.saved({ try await service.items(query, cursor: cursor) }),
              epoch == self.epoch, parts.last?.until == cursor
        else { return false }
        parts.append(Part(
            after: cursor,
            until: read.value.nextCursor,
            items: Self.unique(read.value.items),
            revision: revision,
            read: nextRead(),
            readAt: read.savedAt ?? now(),
        ))
        rebuild()
        return true
    }

    /// Reads a part again between the places it was read between, and puts the answer in its
    /// place: an item added there is in it, one deleted or moved away is not. A failed read
    /// keeps the rows; the part is tried again the next time it comes on screen.
    private func readAgain(part index: Int) async {
        guard let query = loadedQuery, parts.indices.contains(index), !parts[index].isReading else { return }
        let (epoch, revision) = (epoch, revision)
        let part = parts[index]
        parts[index].isReading = true
        defer {
            if epoch == self.epoch {
                parts[index].isReading = false
            }
        }
        // The most a read can ask for: a part that grew by a few items is still one read.
        var request = ItemPageRequest(
            cursor: part.after,
            until: part.until,
            limit: ItemPageRequest.largestPage,
            includesTotal: index == 0,
        )
        var rows: [ItemSummary] = []
        var total: Int?
        var until = part.until
        do {
            for _ in 0 ..< Self.maxReadsOfAPart {
                let page = try await service.items(query, page: request)
                guard epoch == self.epoch else { return }
                rows += page.items
                total = total ?? page.total
                guard let next = page.nextCursor else { break }
                if part.until == nil {
                    // The list ended in this part and goes on past it now: the rest loads as
                    // she scrolls.
                    until = next
                    break
                }
                request = ItemPageRequest(cursor: next, until: part.until, limit: ItemPageRequest.largestPage)
            }
        } catch {
            guard epoch == self.epoch else { return }
            readFailed(error, part: index)
            return
        }
        parts[index].items = Self.unique(rows)
        parts[index].until = until
        parts[index].revision = revision
        parts[index].read = nextRead()
        parts[index].readAt = now()
        if index == 0 {
            savedCopy = nil
            self.total = total ?? self.total
        }
        rebuild()
    }

    /// A part could not be read again. Signed out, the list says so. With no connection the
    /// rows stay as the copy they now are, with when its oldest part was read.
    private func readFailed(_ error: APIFailure, part index: Int) {
        if error.isUnauthenticated {
            clear()
            phase = .signedOut
        } else if index == 0, error == .networkUnavailable, savedCopy == nil {
            savedCopy = SavedCopy(savedAt: parts.map(\.readAt).min())
        }
    }

    /// ``items`` and where each one is, from ``parts``. An item read into two parts moved
    /// between the two reads: it is where the later read has it.
    private func rebuild() {
        var partOf: [String: Int] = [:]
        for (index, part) in parts.enumerated() {
            for item in part.items where partOf[item.id].map({ parts[$0].read < part.read }) ?? true {
                partOf[item.id] = index
            }
        }
        var flat: [ItemSummary] = []
        var places: [String: Place] = [:]
        for (index, part) in parts.enumerated() {
            for item in part.items where partOf[item.id] == index {
                places[item.id] = Place(part: index, row: flat.count)
                flat.append(item)
            }
        }
        self.places = places
        if flat != items {
            items = flat
        }
        remember(brandsOf: flat)
        selection.formIntersection(places.keys)
        onScreen.formIntersection(places.keys)
    }

    /// The items of one answer, each once: one that moved while a part was read in several
    /// pages can be in two of them.
    private static func unique(_ items: [ItemSummary]) -> [ItemSummary] {
        var seen: Set<String> = []
        return items.filter { seen.insert($0.id).inserted }
    }

    private func isNearEnd(_ itemID: String) -> Bool {
        guard let row = places[itemID]?.row else { return false }
        return row >= items.count - Self.loadAheadRows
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

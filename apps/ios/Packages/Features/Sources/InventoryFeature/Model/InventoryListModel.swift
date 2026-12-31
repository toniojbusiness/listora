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
            if !InventoryPlace.isSameList(query, oldValue) {
                kept = nil
                keepPlace(atTop: true)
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
    /// Whether the list goes on past what is loaded.
    private(set) var hasMore = false
    /// Where the rows are on screen, so that what she is looking at stays put.
    let scroll = InventoryScroll()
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
    var isSelecting = false
    /// The chosen items' ids.
    var selection: Set<String> = []

    /// The list as it was read. The screen follows ``items`` and ``hasMore``, which change
    /// only when what they show does (``publish()``).
    @ObservationIgnored private var list = ItemListParts()
    /// The query `list` was read for; nil until a first page has loaded.
    @ObservationIgnored private var loadedQuery: InventoryQuery?
    /// Counts up each time something may have changed on the server. A part read before that
    /// is read again once it is on screen.
    @ObservationIgnored private var revision = 0
    /// Counts up when the list is replaced; a read started before that is dropped.
    @ObservationIgnored private var epoch = 0
    /// The rows on screen, by item id.
    @ObservationIgnored private var onScreen: Set<String> = []
    private let service: any InventoryService
    private let isSignedIn: @MainActor () -> Bool
    private let defaults: UserDefaults
    private let now: @MainActor () -> Date
    /// Whether her search, filters, and place are kept for the next launch.
    @ObservationIgnored private var keepsPlace = false
    /// What was kept, until the list it is of has loaded.
    @ObservationIgnored private var kept: InventoryPlace?
    /// A list that waits to be shown until she stops scrolling (``InventoryScroll/Change/waits``).
    @ObservationIgnored private var isWaitingToShow = false

    /// `keepsPlace` starts the list with the search, the filters, and the place that were kept on
    /// the device, and keeps them there from then on (the Inventory tab). `scope` holds the list to one scope's items,
    /// in that scope's order (a client's page).
    init(
        service: any InventoryService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        defaults: UserDefaults = .standard,
        scope: ClientScope? = nil,
        keepsPlace: Bool = false,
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
            let sort = ItemSort.chosen(in: defaults)
            query.sort = sort
            if keepsPlace, let place = InventoryPlace.load(from: defaults) {
                query = place.query
                query.sort = sort
                kept = place
            }
        }
        // Last: what was kept is not written over by reading it.
        self.keepsPlace = keepsPlace && scope == nil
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
        if loadedQuery == query, !list.isEmpty {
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
        guard loadedQuery == query, !list.isEmpty else { return }
        revision += 1
        let showing = Set(onScreen.compactMap { list.places[$0]?.part }).union([0])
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
        if let place = list.places[itemID], list.parts[place.part].revision < revision {
            await readAgain(part: place.part)
        }
        if isNearEnd(itemID) {
            await loadMore()
        }
    }

    func rowDisappeared(_ itemID: String) {
        onScreen.remove(itemID)
        scroll.rowDisappeared(itemID)
    }

    /// She stopped scrolling: a list that waited is shown, and where she is now is kept.
    func stoppedScrolling() {
        scroll.stoppedScrolling()
        if isWaitingToShow {
            publish()
        }
        if let first = items.first?.id, onScreen.contains(first) {
            scroll.closeGaps()
        }
        keepPlace()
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
            // The same client's items: the list and her place in it stay.
            let isLoaded = loadedQuery == query
            query.owner = .client(current)
            if isLoaded {
                loadedQuery = query
            }
        }
    }
}

/// Reading the list: its first page, the next one, and a part again.
extension InventoryListModel {
    /// How many pages a part is read in at most, when it grew past one since it was read.
    private static let maxReadsOfAPart = 10

    private func clear() {
        epoch += 1
        list.removeAll()
        loadedQuery = nil
        total = nil
        savedCopy = nil
        publish()
    }

    /// The first page for the current query, in place of everything loaded.
    private func loadFirst() async {
        let query = query
        let wanted = kept.flatMap { InventoryPlace.isSameList($0.query, query) ? $0.row : nil }
        if items.isEmpty {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved {
                try await service.items(query, page: ItemPageRequest(includesTotal: true))
            }
            var first = ItemListParts()
            first.start(with: read.value, revision: revision, at: read.savedAt ?? now())
            if let wanted {
                await readDown(to: wanted, in: &first, for: query)
            }
            guard query == self.query else { return }
            epoch += 1
            savedCopy = SavedCopy(savedAt: read.savedAt)
            list = first
            loadedQuery = query
            kept = nil
            total = read.value.total
            scroll.start(at: wanted.flatMap { first.row(at: $0) })
            publish()
            phase = .loaded
            keepPlace()
        } catch {
            guard query == self.query else { return }
            phase = error.isUnauthenticated ? .signedOut : .failed(message: error.message)
        }
    }

    /// Reads on until the item she was at is there, or, when it is gone, a page past where it was.
    /// A page that cannot be read ends it: she is then put as near as what was read allows.
    private func readDown(to row: InventoryPlace.Row, in list: inout ItemListParts, for query: InventoryQuery) async {
        while list.places[row.itemID] == nil, list.items.count < row.index + ItemPageRequest.largestPage,
              query == self.query, let cursor = list.nextCursor,
              let read = try? await OfflineRead.saved({ try await service.items(query, cursor: cursor) })
        {
            list.append(read.value, after: cursor, revision: revision, at: read.savedAt ?? now())
        }
    }

    /// The page after the last part; false when there is none, or it could not be read (the
    /// rows already shown stay, and scrolling to the end again tries once more).
    private func readNextPart() async -> Bool {
        guard let query = loadedQuery, query == self.query, let cursor = list.nextCursor else { return false }
        let epoch = epoch
        guard let read = try? await OfflineRead.saved({ try await service.items(query, cursor: cursor) }),
              epoch == self.epoch, list.nextCursor == cursor
        else { return false }
        list.append(read.value, after: cursor, revision: revision, at: read.savedAt ?? now())
        publish()
        return true
    }

    /// Reads a part again between the places it was read between, and puts the answer in its
    /// place: an item added there is in it, one deleted or moved away is not. A failed read
    /// keeps the rows; the part is tried again the next time it comes on screen.
    private func readAgain(part index: Int) async {
        guard let query = loadedQuery, list.parts.indices.contains(index), !list.parts[index].isReading
        else { return }
        let (epoch, revision) = (epoch, revision)
        let part = list.parts[index]
        list.setReading(true, part: index)
        defer {
            if epoch == self.epoch {
                list.setReading(false, part: index)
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
        var counted: Int?
        var until = part.until
        do {
            for _ in 0 ..< Self.maxReadsOfAPart {
                let page = try await service.items(query, page: request)
                guard epoch == self.epoch else { return }
                rows += page.items
                counted = counted ?? page.total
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
        list.replace(index, with: rows, until: until, revision: revision, at: now())
        if index == 0 {
            if savedCopy != nil {
                scroll.willChangeAbove(items)
                savedCopy = nil
            }
            total = counted ?? total
        }
        publish()
    }

    /// A part could not be read again. Signed out, the list says so. With no connection the
    /// rows stay as the copy they now are, with when its oldest part was read.
    private func readFailed(_ error: APIFailure, part index: Int) {
        if error.isUnauthenticated {
            clear()
            phase = .signedOut
        } else if index == 0, error == .networkUnavailable, savedCopy == nil {
            scroll.willChangeAbove(items)
            savedCopy = SavedCopy(savedAt: list.oldestRead)
        }
    }

    /// Shows what was read: the screen is told only of what changed, and what she is looking at
    /// stays where it is. A change above it waits while she scrolls.
    private func publish() {
        if items != list.items {
            isWaitingToShow = scroll.willShow(list.items, insteadOf: items) == .waits
            guard !isWaitingToShow else { return }
            items = list.items
        }
        if hasMore != (list.nextCursor != nil) {
            hasMore.toggle()
        }
        remember(brandsOf: list.items)
        // An item that is gone is no longer chosen.
        if !selection.allSatisfy({ list.places[$0] != nil }) {
            selection = selection.filter { list.places[$0] != nil }
        }
        onScreen.formIntersection(list.places.keys)
    }

    /// Keeps the search, the filters, and where she is, for after the system ended the app.
    private func keepPlace(atTop: Bool = false) {
        guard keepsPlace else { return }
        var place = InventoryPlace(query: query)
        if !atTop, !scroll.isAtTop, let row = scroll.topRow(in: items, from: items),
           let index = list.places[row.itemID]?.row
        {
            place.row = .init(itemID: row.itemID, index: index, top: row.span.top, height: row.span.height)
        }
        place.save(to: defaults)
    }

    private func isNearEnd(_ itemID: String) -> Bool {
        guard let row = list.places[itemID]?.row else { return false }
        return row >= items.count - Self.loadAheadRows
    }

    private func remember(brandsOf items: [ItemSummary]) {
        let read = Self.brands(brands, adding: items)
        if read != brands {
            brands = read
        }
    }
}

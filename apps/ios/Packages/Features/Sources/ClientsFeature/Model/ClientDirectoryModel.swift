import APIClient
import Core
import Foundation
import Observation

/// The account's clients, as every clients screen and the sidebar read them: who they are, how
/// many items wait to be sorted, and how many are the seller's own. Loaded when the app opens
/// and after anything here changes them; forgotten at sign-out.
@MainActor
@Observable
public final class ClientDirectoryModel {
    public enum Phase: Equatable {
        /// Nothing read yet.
        case idle
        case loading
        case loaded
        /// The clients could not be read; `message` is safe to show. Clients already read stay.
        case failed(message: String)
    }

    public private(set) var phase: Phase = .idle
    /// Set while the clients shown are the copy saved on this device, with no connection.
    public private(set) var savedCopy: SavedCopy?
    public private(set) var clients: [Client] = []
    public private(set) var unsortedItemCount = 0
    public private(set) var ownItemCount = 0
    /// True once the clients were read, so "no clients" is known rather than assumed.
    public private(set) var hasLoaded = false
    /// The "To sort" page is open. Its row stays in the side list until the seller leaves the
    /// page, even once nothing waits there: sorting the last items must not take the page, and
    /// the codes still being typed on it, away.
    public var isSorting = false
    /// Counts up each time items moved or a code changed, so an open list of items reads again.
    public private(set) var itemsRevision = 0

    private let service: any ClientsService
    private let isSignedIn: @MainActor () -> Bool
    private var loading: Task<Void, Never>?
    /// Which read is the current one; an answer to an earlier one is dropped.
    private var loadID = 0

    public init(service: any ClientsService, isSignedIn: @escaping @MainActor () -> Bool = { true }) {
        self.service = service
        self.isSignedIn = isSignedIn
    }

    /// The side list's rows, top to bottom: Everyone, each client by number, My own, and To sort
    /// while anything waits there. None until the clients were read: a list that may be wrong is
    /// not shown.
    public var entries: [ClientScope] {
        guard hasLoaded else { return [] }
        var entries: [ClientScope] = [.everyone]
        entries += clients.map { .client($0.reference) }
        entries.append(.own)
        if unsortedItemCount > 0 || isSorting {
            entries.append(.unsorted)
        }
        return entries
    }

    public func client(id: String) -> Client? {
        clients.first { $0.id == id }
    }

    /// What a scope's items read as. A client's are two numbers, for sale and sold, in the
    /// server's words ("8 for sale, 4 sold"), since "12 items" said nothing of what was left to
    /// sell; every other scope's are counted ("12 items").
    public func itemsText(in scope: ClientScope) -> String {
        if case let .client(reference) = scope, let note = client(id: reference.id)?.itemsNote {
            return note
        }
        let count = itemCount(in: scope)
        return count == 1 ? "1 item" : "\(count) items"
    }

    /// Every item the scope holds, as the directory counts them.
    public func itemCount(in scope: ClientScope) -> Int {
        switch scope {
        case .everyone: clients.reduce(ownItemCount) { $0 + $1.itemCount }
        case let .client(reference): client(id: reference.id)?.itemCount ?? 0
        case .own: ownItemCount
        case .unsorted: unsortedItemCount
        }
    }

    /// Reads the clients. Signed out it asks for nothing; a second call while one runs waits for
    /// the first.
    public func refresh() async {
        if let loading {
            await loading.value
            return
        }
        guard isSignedIn() else { return }
        loadID += 1
        let id = loadID
        let task = Task {
            await load(id)
            if loadID == id {
                loading = nil
            }
        }
        loading = task
        await task.value
    }

    private func load(_ id: Int) async {
        if !hasLoaded {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved { try await service.directory() }
            let directory = read.value
            // Signed out while the answer was on its way: the next person sees none of it.
            guard loadID == id else { return }
            savedCopy = SavedCopy(savedAt: read.savedAt)
            clients = directory.clients
            unsortedItemCount = directory.unsortedItemCount
            ownItemCount = directory.ownItemCount
            hasLoaded = true
            phase = .loaded
        } catch {
            guard loadID == id else { return }
            phase = .failed(message: error.message)
        }
    }

    /// A client the server just saved: shown at once, in number order.
    public func saved(_ client: Client) {
        clients.removeAll { $0.id == client.id }
        clients.append(client)
        clients.sort { $0.number < $1.number }
    }

    /// A client the server just deleted.
    public func deleted(clientID: String) {
        clients.removeAll { $0.id == clientID }
    }

    /// Items moved or a code changed: open lists read again, and the counts follow.
    public func itemsChanged() async {
        itemsRevision += 1
        // A read already on its way may have left before the change: wait it out, then read.
        await loading?.value
        await refresh()
    }

    /// The session ended: forget everything, so the next person sees none of it.
    public func signedOut() {
        loadID += 1
        loading = nil
        clients = []
        unsortedItemCount = 0
        ownItemCount = 0
        hasLoaded = false
        isSorting = false
        savedCopy = nil
        phase = .idle
    }
}

import APIClient
import Foundation
import ListoraAPI
import Observation

/// The listings that did not go through, read while the app is open, and what to show of them
/// by itself (docs/features/failed-posts.md): when a listing fails while the seller is in the
/// app, its details open so she can check them; when several fail at once, one short list opens
/// and each row opens its own details. Nothing here changes a listing: it only reads.
///
/// What had already failed when the app was opened is not news: it stays on its item's screen,
/// with its Retry and its details. Only a failure that arrives after that opens anything, once,
/// and only while nothing else is on screen over the app.
@MainActor
@Observable
public final class FailedPostsModel {
    /// What opens by itself: one failed listing, or the short list of several.
    public struct Presentation: Identifiable {
        public let id = UUID()
        let posts: [FailedPost]
    }

    /// The sheet over the app; nil while there is nothing new to show.
    public var presentation: Presentation?
    /// Whether a sheet can open now: false while another one is up (a sheet cannot open over an
    /// open one), and then the failures wait for the next look.
    public var canPresent: @MainActor () -> Bool = { true }

    /// The failures already known, by listing and time; nil until the first read.
    private var known: Set<String>?
    /// New failures not shown yet, oldest first.
    private var waiting: [FailedPost] = []
    private let service: any InventoryService
    private let isSignedIn: @MainActor () -> Bool

    init(service: any InventoryService, isSignedIn: @escaping @MainActor () -> Bool) {
        self.service = service
        self.isSignedIn = isSignedIn
    }

    /// Reads the server every `interval` while the app is open.
    public func follow(every interval: Duration = .seconds(15)) async {
        while !Task.isCancelled {
            await check()
            try? await Task.sleep(for: interval)
        }
    }

    /// The next person starts with nothing known and nothing waiting.
    public func signedOut() {
        known = nil
        waiting = []
        presentation = nil
    }

    /// One look: notes what failed since the look before, and opens it when it can. A read that
    /// fails changes nothing; the next one catches up.
    func check() async {
        guard isSignedIn() else { return signedOut() }
        guard let posts = try? await service.failedPosts(itemID: nil, listingID: nil) else { return }
        let keys = Set(posts.map(\.failureKey))
        guard let known else {
            known = keys
            return
        }
        let stillFailed = waiting.filter { keys.contains($0.failureKey) }
        let fresh = posts.filter { !known.contains($0.failureKey) }
        // The server's order is newest first; she reads them in the order they failed.
        waiting = stillFailed + fresh.reversed()
        self.known = known.union(keys)
        open()
    }

    /// Shows what waits, unless something is already showing.
    private func open() {
        guard presentation == nil, !waiting.isEmpty, canPresent() else { return }
        presentation = Presentation(posts: waiting)
        waiting = []
    }
}

extension FailedPost {
    /// One failure of one listing: a later try that fails again is another one.
    var failureKey: String {
        "\(id)|\(failedAt.timeIntervalSince1970)"
    }
}

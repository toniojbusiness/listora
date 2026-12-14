import Foundation
import Synchronization

/// How a release build finds its server (docs/features/server-discovery.md). The build carries no
/// server address: it fetches a small signed settings file from the addresses it was built with,
/// accepts it only when it verifies (``ServerSettingsVerifier``) and its sequence number is higher
/// than the kept file's, and keeps the last good one on the device. That one serves at launch;
/// ``refresh(_:)`` looks for a newer one in the background, when the app comes forward, and
/// whenever the server cannot be reached. A file that is tampered with, unsigned, older, or names
/// a plain http address changes nothing.
public final class ServerDiscovery: Sendable {
    /// Why the app looks for a newer file, which sets how soon it may look again.
    public enum Reason: Sendable {
        /// The app started or came forward.
        case foreground
        /// A request could not reach the server.
        case unreachable
        /// The seller tapped Check again.
        case manual

        /// Looks again no sooner than this after the last look; nil always looks.
        var minimumInterval: TimeInterval? {
            switch self {
            case .manual: nil
            case .foreground: 10 * 60
            case .unreachable: 30
            }
        }
    }

    /// Fetches the file at an address: its bytes, or nil when it could not be read.
    public typealias Fetch = @Sendable (URL) async -> Data?

    private struct State {
        var current: ServerSettings?
        var kept: KeptServerSettings?
        var lastLook: Date?
        var look: Task<Void, Never>?
        var watchers: [UUID: AsyncStream<ServerSettings>.Continuation] = [:]
    }

    private let configuration: ServerDiscoveryConfiguration
    private let verifier: ServerSettingsVerifier
    private let store: any ServerSettingsStore
    private let fetch: Fetch
    private let now: @Sendable () -> Date
    private let state: Mutex<State>

    public init(
        configuration: ServerDiscoveryConfiguration,
        store: any ServerSettingsStore,
        fetch: @escaping Fetch = ServerDiscovery.fetchOverHTTPS,
        now: @escaping @Sendable () -> Date = Date.init,
    ) {
        let verifier = ServerSettingsVerifier(publicKeys: configuration.publicKeys)
        self.configuration = configuration
        self.verifier = verifier
        self.store = store
        self.fetch = fetch
        self.now = now
        let kept = store.load()
        // The kept file is checked like a fetched one: a copy changed on the device is ignored.
        let current = kept.flatMap { try? verifier.verify($0.file) }
        state = Mutex(State(current: current, kept: current == nil ? nil : kept))
    }

    /// The settings of the last file the app accepted; nil before any.
    public var current: ServerSettings? {
        state.withLock { $0.current }
    }

    /// Where the API is now, or ``ServerDiscoveryConfiguration/unknownServer`` before any file.
    public var apiBaseURL: URL {
        current?.apiBaseURL ?? ServerDiscoveryConfiguration.unknownServer
    }

    /// Listora's own photo hosts now: the API and the photo host of the settings in force, both
    /// https, and none before any file. The phone fetches a listing's photos from these only.
    public var photoHosts: [URL] {
        guard let current else { return [] }
        return [current.apiBaseURL] + (current.mediaBaseURL.map { [$0] } ?? [])
    }

    /// Looks for a newer file, unless it looked too recently for `reason`, and returns the
    /// settings in force afterwards. Looks that overlap share one fetch.
    @discardableResult
    public func refresh(_ reason: Reason = .manual) async -> ServerSettings? {
        await look(for: reason)?.value
        return current
    }

    /// The look `reason` asks for: the one under way, a new one, or none when the last look was
    /// too recent for it.
    func look(for reason: Reason) -> Task<Void, Never>? {
        state.withLock { locked in
            if let look = locked.look {
                return look
            }
            let time = now()
            if let wait = reason.minimumInterval, let last = locked.lastLook, time.timeIntervalSince(last) < wait {
                return nil
            }
            locked.lastLook = time
            let look = Task { [self] in
                await acceptNewest()
                state.withLock { $0.look = nil }
            }
            locked.look = look
            return look
        }
    }

    /// A request could not reach the server: it may have moved. Looks for a newer file, without
    /// making the caller wait.
    public func serverUnreachable() {
        Task { await refresh(.unreachable) }
    }

    /// Every settings file accepted from now on.
    public func changes() -> AsyncStream<ServerSettings> {
        let id = UUID()
        return AsyncStream { continuation in
            state.withLock { $0.watchers[id] = continuation }
            continuation.onTermination = { [weak self] _ in
                self?.state.withLock { $0.watchers[id] = nil }
            }
        }
    }

    /// Names the server in force (``ServerSettings/identity``); nil before any file.
    public var serverID: String? {
        current?.identity
    }

    /// The server the signed-in session was started with; nil when none was started here.
    public var sessionServer: String? {
        state.withLock { $0.kept?.sessionServer }
    }

    /// True when the signed-in session was started with the server now in force. False for a
    /// session from before the server or the sign-in pool changed, which no longer works.
    public var sessionBelongsToServer: Bool {
        state.withLock { locked in
            guard let current = locked.current else { return false }
            return locked.kept?.sessionServer == current.identity
        }
    }

    /// The seller signed in: the session belongs to the server now in force.
    public func sessionStarted() {
        state.withLock { locked in
            guard let current = locked.current, locked.kept != nil else { return }
            locked.kept?.sessionServer = current.identity
            store.save(locked.kept)
        }
    }

    /// Fetches each address in turn and accepts the first file that verifies and is newer than
    /// the kept one. An address that is down, or serves a bad or older file, is passed over.
    private func acceptNewest() async {
        for url in configuration.urls {
            guard let file = await fetch(url), let settings = try? verifier.verify(file) else { continue }
            let watchers: [AsyncStream<ServerSettings>.Continuation]? = state.withLock { locked in
                // No going back: a file replaces the kept one only with a higher sequence number.
                if let current = locked.current, settings.sequence <= current.sequence {
                    return nil
                }
                locked.current = settings
                locked.kept = KeptServerSettings(file: file, sessionServer: locked.kept?.sessionServer)
                store.save(locked.kept)
                return Array(locked.watchers.values)
            }
            guard let watchers else { continue }
            for watcher in watchers {
                watcher.yield(settings)
            }
            return
        }
    }
}

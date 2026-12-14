import Foundation
import Synchronization

/// A read of the server that still has something to show with no connection
/// (docs/features/offline.md). A screen's model opts a read in by making it inside
/// ``saved(isolation:_:)``:
///
/// ```swift
/// let read = try await OfflineRead.saved { try await service.statements(clientID: id) }
/// statements = read.value
/// savedAt = read.savedAt   // nil: the server's answer of now
/// ```
///
/// Every `GET` the read makes through an ``APIClient`` is then kept on the device when the whole
/// read succeeds (``SavedAnswerStore``). When the server cannot be reached, the read runs once
/// more and is answered from what was kept, and ``Answer/savedAt`` says how old that is, for the
/// screen's "Last updated" line. A read is kept and answered as a whole: one that walks several
/// pages never shows some pages of now beside others of last week.
///
/// Only a server that cannot be reached is answered from the device. An answer of the server
/// (not found, refused, an error of its own) is the answer; so is a canceled read. Anything but
/// a `GET` is never kept, and with no connection it fails as it always did: nothing is queued.
public enum OfflineRead {
    /// What a read answered, and whether the device answered for the server.
    public struct Answer<Value> {
        public let value: Value
        /// When the copy shown was saved; nil when the server answered just now.
        public let savedAt: Date?

        public init(value: Value, savedAt: Date? = nil) {
            self.value = value
            self.savedAt = savedAt
        }
    }

    /// How long a read with a copy on the device waits for the server before the copy stands in:
    /// on a connection too weak to answer, the screen shows what it has instead of waiting out
    /// the minute a request is allowed. A read with no copy waits as long as it always did.
    public static let patience: Duration = .seconds(10)

    /// The read the current task is making, which the client's middleware keeps answers for.
    @TaskLocal static var scope: OfflineReadScope?

    /// Makes `read`, keeping the server's answers on the device, or answers it from the copy
    /// kept there when the server cannot be reached. Throws what `read` threw (an ``APIFailure``
    /// as it is, anything else as one) when there is no whole copy to answer from. It runs where
    /// it is called from (a model's main actor).
    ///
    /// `read` is a plain throwing closure so a call needs no annotation: a closure does not take
    /// its error type from the function it is passed to.
    public static func saved<Value>(
        isolation: isolated (any Actor)? = #isolation,
        _ read: () async throws -> Value,
    ) async throws(APIFailure) -> Answer<Value> {
        let live = OfflineReadScope(mode: .live)
        switch await run(read, in: live, isolation: isolation) {
        case let .success(value):
            live.keep()
            return Answer(value: value)
        case let .failure(failure):
            guard live.serverWasUnreachable else { throw failure }
            let kept = OfflineReadScope(mode: .kept)
            guard case let .success(value) = await run(read, in: kept, isolation: isolation),
                  let savedAt = kept.oldestSavedAt
            else {
                throw failure
            }
            return Answer(value: value, savedAt: savedAt)
        }
    }

    private static func run<Value>(
        _ read: () async throws -> Value,
        in scope: OfflineReadScope,
        isolation _: isolated (any Actor)?,
    ) async -> Result<Value, APIFailure> {
        await $scope.withValue(scope) {
            do {
                return try await .success(read())
            } catch {
                return .failure(APIFailure(error))
            }
        }
    }
}

extension OfflineRead.Answer: Sendable where Value: Sendable {}
extension OfflineRead.Answer: Equatable where Value: Equatable {}

/// One run of an ``OfflineRead``: against the server, or against what the device kept.
final class OfflineReadScope: Sendable {
    enum Mode: Sendable {
        /// Ask the server, and hold its answers to keep once the read succeeds.
        case live
        /// Ask nothing of the server: answer from what the device kept.
        case kept
    }

    private struct State {
        var fetched: [Fetched] = []
        var serverWasUnreachable = false
        var oldestSavedAt: Date?
    }

    private struct Fetched {
        let key: String
        let answer: SavedAnswer
        let account: String
        let store: SavedAnswerStore
    }

    let mode: Mode
    private let state = Mutex(State())

    init(mode: Mode) {
        self.mode = mode
    }

    /// A request of this read got no answer: no connection, a timeout, a dropped one.
    var serverWasUnreachable: Bool {
        state.withLock { $0.serverWasUnreachable }
    }

    /// The oldest copy this run was answered from; nil when it was answered from none.
    var oldestSavedAt: Date? {
        state.withLock { $0.oldestSavedAt }
    }

    func unreachable() {
        state.withLock { $0.serverWasUnreachable = true }
    }

    /// The server answered `key`: held until the whole read succeeds.
    func fetched(_ answer: SavedAnswer, for key: String, account: String, store: SavedAnswerStore) {
        state.withLock { $0.fetched.append(Fetched(key: key, answer: answer, account: account, store: store)) }
    }

    /// The device answered a request from a copy saved at `savedAt`.
    func answered(savedAt: Date) {
        state.withLock { $0.oldestSavedAt = min($0.oldestSavedAt ?? savedAt, savedAt) }
    }

    /// The read succeeded: its answers become the copy on the device.
    func keep() {
        let fetched = state.withLock { state in
            defer { state.fetched = [] }
            return state.fetched
        }
        for entry in fetched {
            entry.store.save([(entry.key, entry.answer)], account: entry.account)
        }
    }
}

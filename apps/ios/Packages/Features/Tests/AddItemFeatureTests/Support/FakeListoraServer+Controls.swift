import Foundation

/// What a test changes on the fake behind the queue's back: requests that fail, a connection that
/// is cut, files that arrived while the app was not running, forgotten keys, targets about to
/// expire.
extension FakeListoraServer {
    struct Fault {
        let matches: @Sendable (StubRequest) -> Bool
        var remaining: Int
        /// nil: never answer.
        let reply: StubReply?
        /// The server does what the request asks, and its answer is lost on the way back.
        var losesAnswer = false
        /// The connection goes with the lost answer, and stays gone until
        /// ``restoreConnection()``.
        var cutsConnection = false
    }

    /// Marks a file as uploaded without receiving its bytes through a request, as when a
    /// transfer finished while the app was not running.
    func markUploaded(fileID: String, bytes: Data) {
        state.withLock { state in
            state.files[fileID]?.status = "uploaded"
            state.files[fileID]?.bytes = bytes
        }
    }

    /// The next `times` requests matching `matches` get `reply` (nil: no answer at all).
    func fail(_ matches: @escaping @Sendable (StubRequest) -> Bool, times: Int = 1, with reply: StubReply?) {
        state.withLock { $0.faults.append(Fault(matches: matches, remaining: times, reply: reply)) }
    }

    /// Cuts the connection: no request reaches the server or its storage, and the app sees
    /// that there is no connection, until ``restoreConnection()``.
    func cutConnection() {
        state.withLock { $0.isCut = true }
    }

    func restoreConnection() {
        state.withLock { $0.isCut = false }
    }

    /// The next `times` requests matching `matches` reach the server, which does what they ask,
    /// and their answers are lost on the way back: the app sees a dropped connection. With
    /// `cuttingConnection` the connection is gone from that answer on, as ``cutConnection()``
    /// leaves it, with no moment between the two in which a request sent again gets through.
    func loseAnswer(
        to matches: @escaping @Sendable (StubRequest) -> Bool,
        times: Int = 1,
        cuttingConnection: Bool = false,
    ) {
        state.withLock { state in
            state.faults.append(Fault(
                matches: matches,
                remaining: times,
                reply: nil,
                losesAnswer: true,
                cutsConnection: cuttingConnection,
            ))
        }
    }

    /// Drops every stored `Idempotency-Key` answer, as the server does after 24 hours.
    func forgetIdempotencyKeys() {
        state.withLock { $0.replays = [:] }
    }

    /// Makes a file's upload target expire at `date`, as the server caps it at the session's
    /// expiry.
    func expireTarget(ofFile fileID: String, at date: Date) {
        let expiresAt = date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        state.withLock { $0.files[fileID]?.targetExpiresAt = expiresAt }
    }

    /// The answer stored for an `Idempotency-Key`, if any: the same answer for the same request,
    /// and `422 idempotency_key_reused` for the key with another body, as the server answers.
    static func replay(of key: String, for request: StubRequest, in state: State) -> StubReply? {
        guard let replay = state.replays[key] else { return nil }
        guard let stored = state.replayBodies[key], stored != request.body else { return replay }
        // The same JSON in another key order is the same request.
        let same = json(stored).map { NSDictionary(dictionary: $0).isEqual(to: json(request.body) ?? [:]) } ?? false
        return same ? replay : .error(
            422,
            code: "idempotency_key_reused",
            message: "This Idempotency-Key was already used for a different request.",
            retryable: false,
        )
    }
}

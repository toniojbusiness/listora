import APIClient
import Foundation

/// The upload queue with no connection (docs/features/offline.md).
extension PhotoUploader {
    /// The queue's wait for a server it could not reach. It is the queue's, not a row's: with no
    /// connection nothing is wrong with any draft or photo, so none of them counts a failed
    /// attempt, none stops for the seller's Retry, and each keeps its place, which keeps a
    /// client's items in the order they were added however long the connection is gone. The
    /// queue asks again when the wait is over (longer each time, ``RetryPolicy/offlineDelay``),
    /// and at once when the connection comes back (``connectionMayBeBack()``).
    struct OfflineWait: Equatable, Sendable {
        /// Nothing is asked of the server before then; nil while it can be reached.
        var until: Date?
        /// Tries in a row that got no answer.
        var probes = 0

        func isOver(at time: Date) -> Bool {
            until.map { $0 <= time } ?? true
        }
    }

    /// Whether `failure` says the server could not be reached, which starts or extends the wait
    /// for a connection instead of counting against the row whose request it was.
    func serverUnreachable(_ failure: APIFailure) -> Bool {
        guard failure.statusCode == nil, failure.code == APIFailure.networkUnavailable.code else { return false }
        offline.probes += 1
        offline.until = now().addingTimeInterval(policy.offlineDelay(afterProbe: offline.probes).timeInterval)
        return true
    }

    /// The connection may be back (the system says so, someone signed in, the seller asked):
    /// asks the server now instead of waiting out ``OfflineWait/until``, and starts the waits
    /// over from the shortest. A request sent before this news can still fail after it, and
    /// must not send the queue back to the long wait it had reached.
    func connectionMayBeBack() {
        offline = OfflineWait()
        wake()
    }
}

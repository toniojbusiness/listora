import APIClient
import Foundation

/// Recording a request's failure: a wait by the policy, or a stop the seller sees. A request
/// that got no answer at all is neither (``serverUnreachable(_:)``): the queue waits for the
/// connection and the row keeps its place.
extension PhotoUploader {
    /// Records a failed request of a photo: waits by the policy, or stops with the reason. A `401`
    /// is not counted: the token is gone, and the photo waits for the next sign-in.
    /// `setsBack`: the failure sends the photo back to an earlier step, which sends new requests,
    /// so it is retried even when the server called it final; it keeps counting toward the policy's
    /// limit after that step succeeds again.
    func recordPhotoFailure(
        _ photoID: String,
        _ failure: APIFailure,
        setsBack: Bool = false,
        also change: @escaping @Sendable (inout DraftPhotoRecord) -> Void = { _ in },
    ) {
        guard !serverUnreachable(failure) else { return }
        let next = retryUpdate(for: failure, stops: true, setsBack: setsBack)
        _ = try? store.updatePhoto(photoID) { photo in
            change(&photo)
            photo.retry = next(photo.retry)
        }
    }

    func recordDraftFailure(_ draftID: String, _ failure: APIFailure) {
        guard !serverUnreachable(failure) else { return }
        let next = retryUpdate(for: failure, stops: true)
        _ = try? store.updateDraft(draftID) { $0.retry = next($0.retry) }
    }

    /// Deletions never stop: they keep retrying at the longest delay until the server confirms.
    func recordDeletionFailure(_ deletionID: String, _ failure: APIFailure) {
        guard !serverUnreachable(failure) else { return }
        let next = retryUpdate(for: failure, stops: false)
        try? store.updateDeletion(deletionID) { $0.retry = next($0.retry) }
    }

    func retryUpdate(
        for failure: APIFailure,
        stops: Bool,
        setsBack: Bool = false,
    ) -> @Sendable (RetryState) -> RetryState {
        let policy = policy
        let now = now()
        return { state in
            var state = state
            guard !failure.isUnauthenticated else {
                state.retryAt = now.addingTimeInterval(policy.baseDelay.timeInterval)
                return state
            }
            state.attempt += 1
            if setsBack {
                state.setbacks += 1
            }
            if stops, !(failure.retryable || setsBack) || state.attempt >= policy.maxAttempts {
                state.failure = failure.message
                state.retryAt = nil
            } else {
                let delay = policy.delay(afterAttempt: state.attempt, retryAfter: failure.retryAfter)
                state.retryAt = now.addingTimeInterval(delay.timeInterval)
            }
            return state
        }
    }
}

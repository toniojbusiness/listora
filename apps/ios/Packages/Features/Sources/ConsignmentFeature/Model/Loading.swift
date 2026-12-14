import APIClient

/// Where a screen's read of the server stands.
enum LoadPhase: Equatable, Sendable {
    case loading
    case loaded
    /// Nobody is signed in: the screen offers the sign-in and calls nothing.
    case signedOut
    case failed(message: String)
}

/// A call's answer or its failure, so several calls can run side by side and each be read after.
func attempt<Value: Sendable>(
    _ call: @Sendable () async throws(APIFailure) -> Value,
) async -> Result<Value, APIFailure> {
    do {
        return try await .success(call())
    } catch {
        return .failure(error)
    }
}

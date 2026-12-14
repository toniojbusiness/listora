/// Where a screen's read of the server stands.
public enum UpdateLoadPhase: Equatable, Sendable {
    case loading
    case loaded
    /// Nobody is signed in: the screen offers the sign-in and calls nothing.
    case signedOut
    case failed(message: String)
}

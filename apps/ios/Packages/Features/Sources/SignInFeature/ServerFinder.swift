import Foundation

/// What the sign-in needs of a build that finds its server (Core's `ServerDiscovery`,
/// docs/features/server-discovery.md): whether it has found one, what the seller should read, and
/// which server a session belongs to. The app gives the model one; a build with a server of its
/// own gives it none.
public protocol ServerFinder: Sendable {
    /// Names the server in force (its API and sign-in pool); nil before the app has found one.
    var serverID: String? { get }
    /// The server the signed-in session was started with; nil when none was started here.
    var sessionServerID: String? { get }
    /// Plain words for the seller from the settings file, shown on the sign-in screen.
    var notice: String? { get }
    /// The seller signed in: the session belongs to the server in force.
    func sessionStarted()
    /// Looks for newer settings. `byHand`: the seller asked, so it looks even if it just did.
    func look(byHand: Bool) async
    /// Yields each time newer settings were accepted.
    func changes() -> AsyncStream<Void>
}

import APIClient
import Foundation
import SignInFeature
import Synchronization
import Testing

/// A build that finds its server (docs/features/server-discovery.md): the setup screen until it
/// has found one, and a clean sign-out when the server or its sign-in pool changes.
@MainActor
struct ServerSetupTests {
    private let harness = SignInHarness()
    private let server = ScriptedServer()

    private func model(_ method: ScriptedSignIn = ScriptedSignIn()) -> SignInModel {
        let clock = harness.clock
        return SignInModel(method: method, tokens: harness.tokens, server: server, now: { clock.now })
    }

    /// Signed in on the server "one".
    private func signedIn(_ method: ScriptedSignIn = ScriptedSignIn()) async -> SignInModel {
        server.found("one")
        let model = model(method)
        model.email = "owner@example.com"
        await model.requestCode()
        model.enterCode("123456")
        await model.signIn()
        return model
    }

    @Test
    func `before the server is found the setup screen shows, and Check again finds nothing calmly`() async {
        let model = model()
        #expect(model.stage == .settingUp)
        #expect(!model.isSignedIn)
        #expect(!model.stillSettingUp)

        await model.checkAgain()

        #expect(model.stage == .settingUp)
        #expect(model.stillSettingUp, "the screen says it is not ready yet")
        #expect(model.problem == nil, "being set up is not an error")
        #expect(server.looks == [true])
    }

    @Test
    func `tapping Check again opens the sign-in once the server is published`() async {
        let model = model()
        await model.checkAgain()
        server.publish("one", notice: "Welcome. Sign in with your email.")

        await model.checkAgain()

        #expect(model.stage == .enterEmail)
        #expect(!model.stillSettingUp)
        #expect(model.serverNotice == "Welcome. Sign in with your email.")
        #expect(model.notice == nil)
    }

    @Test
    func `the app looks as it starts and opens the sign-in without a tap`() async throws {
        server.publish("one")
        let model = model()
        #expect(model.stage == .settingUp)
        let following = Task { await model.follow() }
        defer { following.cancel() }

        try await eventually { model.stage == .enterEmail }

        #expect(model.stage == .enterEmail)
        #expect(server.looks == [false])
    }

    @Test
    func `the setup screen's own look opens the sign-in too`() async {
        let model = model()
        server.publish("one")
        await model.checkQuietly()
        #expect(model.stage == .enterEmail)
        #expect(!model.stillSettingUp)
    }

    @Test
    func `signing in ties the session to the server in force`() async {
        let model = await signedIn()
        #expect(model.stage == .signedIn(email: "owner@example.com"))
        #expect(server.sessionServerID == "one")
    }

    @Test
    func `a moved server signs the seller out cleanly and asks her to sign in again`() async throws {
        let method = ScriptedSignIn()
        let model = await signedIn(method)
        let signOuts = Counter()
        model.onSignOut = { signOuts.value += 1 }
        let following = Task { await model.follow() }
        defer { following.cancel() }
        try await eventually { server.looks.count == 1 }

        server.publish("two")
        await server.look(byHand: false)
        try await eventually { !model.isSignedIn }

        #expect(model.stage == .enterEmail)
        #expect(model.notice == SignInModel.serverMoved)
        #expect(model.email == "owner@example.com", "her email is kept for the new sign-in")
        #expect(harness.tokens.grant == nil)
        #expect(signOuts.value == 1)
        #expect(method.signedOut.withLock { $0 }.isEmpty, "the old pool is not asked to revoke anything")

        // She signs in again, on the new server.
        await model.requestCode()
        model.enterCode("654321")
        await model.signIn()
        #expect(model.isSignedIn)
        #expect(server.sessionServerID == "two")
        #expect(model.notice == nil)
    }

    @Test
    func `a new notice alone changes nothing but the notice`() async throws {
        let model = await signedIn()
        let following = Task { await model.follow() }
        defer { following.cancel() }
        try await eventually { server.looks.count == 1 }

        server.publish("one", notice: "Listora will be slow on Sunday morning.")
        await server.look(byHand: false)
        try await eventually { model.serverNotice != nil }

        #expect(model.isSignedIn)
        #expect(harness.tokens.grant != nil)
        #expect(model.serverNotice == "Listora will be slow on Sunday morning.")
        #expect(model.notice == nil)
    }

    @Test
    func `a session of the server before a move is ended at launch`() async throws {
        server.found("two", session: "one")
        harness.tokens.signIn(AccessGrant(accessToken: "t", expiresAt: .distantFuture, email: "owner@example.com"))
        let model = model()
        let signOuts = Counter()
        model.onSignOut = { signOuts.value += 1 }

        #expect(model.stage == .enterEmail, "never shown as signed in")
        #expect(harness.tokens.grant == nil)
        #expect(model.notice == SignInModel.serverMoved)

        let following = Task { await model.follow() }
        defer { following.cancel() }
        try await eventually { signOuts.value == 1 }
        #expect(signOuts.value == 1, "what the app keeps for the account goes once the app has started")
    }

    @Test
    func `an earlier build's session does not get past the setup screen`() {
        harness.tokens.signIn(AccessGrant(accessToken: "t", expiresAt: .distantFuture, email: "owner@example.com"))
        let model = model()
        #expect(model.stage == .settingUp)
        #expect(harness.tokens.grant == nil)
        #expect(model.notice == nil, "the setup screen has its own words")
    }

    @Test
    func `a code asked of the old pool is dropped when the server moves`() async throws {
        server.found("one")
        let model = model()
        model.email = "owner@example.com"
        await model.requestCode()
        #expect(model.stage == .enterCode)
        // Only the setup screen looks by itself.
        await model.checkQuietly()
        #expect(server.looks.isEmpty)
        let following = Task { await model.follow() }
        defer { following.cancel() }
        try await eventually { server.looks.count == 1 }

        server.publish("two")
        await server.look(byHand: false)
        try await eventually { model.stage == .enterEmail }

        #expect(model.stage == .enterEmail)
        #expect(model.email == "owner@example.com")
        #expect(model.notice == nil, "nobody was signed in")
    }

    @Test
    func `a build with a server of its own never shows the setup screen`() {
        let own = harness.model()
        #expect(own.stage == .enterEmail)
        #expect(own.serverNotice == nil)
    }
}

/// A server finder a test publishes settings to: the next look finds them.
final class ScriptedServer: ServerFinder {
    private struct State {
        var serverID: String?
        var sessionServerID: String?
        var notice: String?
        var published: (id: String, notice: String?)?
        var looks: [Bool] = []
        var watchers: [AsyncStream<Void>.Continuation] = []
    }

    private let state = Mutex(State())

    var serverID: String? {
        state.withLock { $0.serverID }
    }

    var sessionServerID: String? {
        state.withLock { $0.sessionServerID }
    }

    var notice: String? {
        state.withLock { $0.notice }
    }

    /// Each look so far: true when the seller asked for it.
    var looks: [Bool] {
        state.withLock { $0.looks }
    }

    /// The server was found before this launch; `session` names the one the session was started with.
    func found(_ id: String, session: String? = nil) {
        state.withLock {
            $0.serverID = id
            $0.sessionServerID = session
        }
    }

    /// What the next look finds.
    func publish(_ id: String, notice: String? = nil) {
        state.withLock { $0.published = (id, notice) }
    }

    func sessionStarted() {
        state.withLock { $0.sessionServerID = $0.serverID }
    }

    func look(byHand: Bool) async {
        let watchers: [AsyncStream<Void>.Continuation] = state.withLock { state in
            state.looks.append(byHand)
            guard let published = state.published else { return [] }
            state.published = nil
            state.serverID = published.id
            state.notice = published.notice
            return state.watchers
        }
        for watcher in watchers {
            watcher.yield()
        }
    }

    func changes() -> AsyncStream<Void> {
        AsyncStream { continuation in
            state.withLock { $0.watchers.append(continuation) }
        }
    }
}

@MainActor
private final class Counter {
    var value = 0
}

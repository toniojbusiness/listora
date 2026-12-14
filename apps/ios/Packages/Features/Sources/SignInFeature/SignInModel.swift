import APIClient
import Foundation
import Observation

/// The session and the way into it: enter the email, request a code, and enter it. The app shows
/// the sign-in screens as its root while ``stage`` is not ``Stage/signedIn(email:)``, so it
/// follows the session (``follow()``) and returns to them when it ends: signing out, the API
/// rejecting the token, a refresh Cognito refuses, or a session that simply expires. Without a
/// method, the build cannot sign in at all (a Staging build whose xcconfig has no Cognito app
/// client). A build that finds its server (``ServerFinder``) shows the setup screen until it has
/// found one, and signs the seller out when the server or its sign-in pool changes.
@MainActor
@Observable
public final class SignInModel {
    public enum Stage: Equatable {
        case unavailable
        /// A build that finds its server has not found one yet: the setup screen.
        case settingUp
        case enterEmail
        case enterCode
        case signedIn(email: String)
    }

    public var email = ""
    /// The code as typed, digits only; change it with ``enterCode(_:)``.
    public private(set) var code = ""
    public private(set) var stage: Stage
    public private(set) var isWorking = false
    public private(set) var problem: SignInProblem?
    /// Why the person is signed out, when it was not their own doing.
    public private(set) var notice: String?
    /// When the last code was sent, which starts the resend cooldown.
    public private(set) var codeSentAt: Date?
    /// Plain words for the seller from the server's settings file.
    public private(set) var serverNotice: String?
    /// The seller tapped Check again on the setup screen and Listora is still not ready.
    public private(set) var stillSettingUp = false

    public let kind: SignInKind?
    /// Signing up with an invite; nil when this build cannot (it has no way to sign in).
    public private(set) var invite: InviteSignUpModel?
    /// The invite sign-up screen is open over the welcome screen.
    public var showsInvite = false
    /// Runs on every sign-out (``signOut()``, ``signOutKeepingScreen()``), not when a session
    /// ends by itself (it expired, or the user pool refused its refresh): what the app keeps on
    /// the phone for the account goes with it.
    @ObservationIgnored public var onSignOut: (@MainActor () -> Void)?
    private let method: (any SignInMethod)?
    private let tokens: AccessTokenStore
    private let server: (any ServerFinder)?
    private let now: @Sendable () -> Date
    /// The server the screens were last shown for (``ServerFinder/serverID``).
    private var serverID: String?
    /// A session of another server was ended at launch, before ``onSignOut`` was set.
    private var owesSignOutHook = false
    private var pending: (any PendingSignIn)?
    private var expiry: Task<Void, Never>?
    /// The session has ended, but the screen that ended it stays until ``finishSignOut()``.
    private var holdsScreen = false

    /// A new code can be requested this long after the last one.
    public static let resendCooldown: TimeInterval = 30
    public static let sessionEnded = "Your session has ended. Sign in again to pick up where you left off."
    public static let serverMoved = "Listora has moved to a new server. Sign in again to carry on. "
        + "Your drafts and photos are still here."

    public init(
        method: (any SignInMethod)?,
        tokens: AccessTokenStore,
        inviteRedeemer: (any InviteRedeemer)? = nil,
        server: (any ServerFinder)? = nil,
        now: @escaping @Sendable () -> Date = Date.init,
    ) {
        self.method = method
        self.tokens = tokens
        self.server = server
        self.now = now
        kind = method?.kind
        serverID = server?.serverID
        serverNotice = server?.notice
        if let server, tokens.grant != nil, server.sessionServerID != serverID || serverID == nil {
            // A session of another server (the one before a move, or an earlier build's) is no
            // use to this one. It goes before any screen shows it as signed in.
            tokens.signOut()
            owesSignOutHook = true
            notice = serverID == nil ? nil : Self.serverMoved
        }
        stage = Self.stage(method: method, grant: tokens.grant, server: server)
        if let inviteRedeemer, method != nil {
            invite = InviteSignUpModel(redeemer: inviteRedeemer) { [weak self] email in
                await self?.signUp(email: email)
            }
        }
    }

    public var isSignedIn: Bool {
        if case .signedIn = stage {
            true
        } else {
            false
        }
    }

    public var canRequestCode: Bool {
        !isWorking && Self.isPlausibleEmail(email)
    }

    public var canSignIn: Bool {
        guard let kind, !isWorking else { return false }
        return kind.codeLengths.contains(code.count)
    }

    /// Whole seconds until a new code can be requested; 0 when it can.
    public func resendWait(at date: Date) -> Int {
        guard let codeSentAt else { return 0 }
        let remaining = codeSentAt.addingTimeInterval(Self.resendCooldown).timeIntervalSince(date)
        return max(0, Int(remaining.rounded(.up)))
    }

    public func requestCode() async {
        guard let method, Self.isPlausibleEmail(email) else { return }
        let email = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        await run(codeStep: false) { () throws(APIFailure) in
            self.pending = try await method.requestCode(email: email)
            self.email = email
            self.code = ""
            self.codeSentAt = self.now()
            self.notice = nil
            self.stage = .enterCode
        }
    }

    /// Sends a new code to the same address, once the cooldown has passed.
    public func resendCode() async {
        guard stage == .enterCode, resendWait(at: now()) == 0 else { return }
        await requestCode()
    }

    /// Takes typed, pasted, or autofilled text as the code: digits only, at most the longest code.
    /// Returns true when a whole code arrived at once (a paste or the keyboard's autofill), which
    /// the screen then submits without a tap.
    @discardableResult
    public func enterCode(_ text: String) -> Bool {
        guard let kind else { return false }
        let digits = String(text.filter(\.isASCIIDigit).prefix(kind.codeLengths.upperBound))
        let arrivedAtOnce = digits.count - code.count > 1
        code = digits
        if problem?.kind == .wrongCode {
            problem = nil
        }
        return arrivedAtOnce && canSignIn
    }

    public func signIn() async {
        guard let pending, canSignIn else { return }
        let code = code
        await run(codeStep: true) { () throws(APIFailure) in
            let grant = try await pending.signIn(code: code)
            self.pending = nil
            self.code = ""
            self.codeSentAt = nil
            self.showsInvite = false
            self.stage = .signedIn(email: grant.email)
            self.server?.sessionStarted()
            self.tokens.signIn(grant)
        }
    }

    /// Back to the email: a different address.
    public func startOver() {
        pending = nil
        code = ""
        problem = nil
        codeSentAt = nil
        if method != nil {
            stage = Self.stage(method: method, grant: nil, server: server)
        }
    }

    public func signOut() {
        if let grant = tokens.grant, let method {
            Task { await method.signOut(grant) }
        }
        notice = nil
        stage = Self.stage(method: method, grant: nil, server: server)
        tokens.signOut()
        onSignOut?()
        startOver()
    }

    /// Ends the session now but keeps the app on screen until ``finishSignOut()``: deleting the
    /// account signs out, and its result (the marketplaces to revoke by hand) must stay readable.
    public func signOutKeepingScreen() {
        holdsScreen = true
        if let grant = tokens.grant, let method {
            Task { await method.signOut(grant) }
        }
        tokens.signOut()
        onSignOut?()
    }

    /// Shows the sign-in after ``signOutKeepingScreen()``, once the person leaves that screen.
    public func finishSignOut() {
        guard holdsScreen else { return }
        holdsScreen = false
        email = ""
        notice = nil
        startOver()
        stage = Self.stage(method: method, grant: nil, server: server)
    }

    /// A screen that found itself signed out (its server answered `401`) sends the person here:
    /// whatever is left of the session goes, and the sign-in screens take over.
    public func showSignIn() {
        if holdsScreen {
            finishSignOut()
        } else if tokens.grant != nil {
            signOut()
        } else if isSignedIn {
            endSession()
        }
    }

    /// Follows the session for as long as the caller runs: a session that ends anywhere (the API's
    /// `401`, a refresh the user pool refuses) shows the sign-in screens, and one that starts
    /// elsewhere shows the app.
    public func follow() async {
        if owesSignOutHook {
            owesSignOutHook = false
            onSignOut?()
        }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.followSession() }
            group.addTask { await self.followServer() }
        }
        expiry?.cancel()
    }

    private func followSession() async {
        for await grant in tokens.changes() {
            apply(grant)
        }
    }

    /// Checks the session again, for an expiry no change announced (on returning to the app), and
    /// whether the server has moved.
    public func refresh() {
        apply(tokens.grant)
        if let server {
            Task { await server.look(byHand: false) }
        }
    }

    private func apply(_ grant: AccessGrant?) {
        expiry?.cancel()
        expiry = nil
        guard let grant else {
            if isSignedIn, !holdsScreen {
                endSession()
            }
            return
        }
        if !isSignedIn {
            pending = nil
            code = ""
            problem = nil
            notice = nil
            showsInvite = false
        }
        stage = .signedIn(email: grant.email)
        // A session without a refresh token (the dev driver's) just ends: nothing announces it.
        if grant.refreshToken == nil {
            let remaining = grant.expiresAt.timeIntervalSince(now())
            expiry = Task { [weak self] in
                try? await Task.sleep(for: .seconds(max(0, remaining)))
                guard !Task.isCancelled else { return }
                self?.refresh()
            }
        }
    }

    /// The session ended without the person signing out: back to the sign-in, with the email kept.
    private func endSession() {
        if case let .signedIn(email) = stage {
            self.email = email
        }
        notice = Self.sessionEnded
        startOver()
        stage = Self.stage(method: method, grant: nil, server: server)
    }

    private static func stage(
        method: (any SignInMethod)?,
        grant: AccessGrant?,
        server: (any ServerFinder)?,
    ) -> Stage {
        if let server, server.serverID == nil {
            return .settingUp
        }
        if let grant {
            return .signedIn(email: grant.email)
        }
        return method == nil ? .unavailable : .enterEmail
    }

    private func run(codeStep: Bool, _ work: @escaping @MainActor () async throws(APIFailure) -> Void) async {
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            try await work()
        } catch {
            let problem = Self.problem(for: error, codeStep: codeStep)
            self.problem = problem
            if codeStep, problem.kind == .wrongCode || problem.kind == .codeExpired {
                code = ""
            }
        }
    }
}

// MARK: - A build that finds its server

extension SignInModel {
    /// Check again, on the setup screen: looks for the server's settings now.
    public func checkAgain() async {
        guard let server, !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        await server.look(byHand: true)
        serverChanged()
        stillSettingUp = stage == .settingUp
    }

    /// The setup screen looks by itself now and then, so the seller need not keep tapping.
    public func checkQuietly() async {
        guard let server, stage == .settingUp else { return }
        await server.look(byHand: true)
        serverChanged()
    }

    /// Looks for newer settings as the app starts, then follows every change.
    private func followServer() async {
        guard let server else { return }
        // Listening first: a change during the look below waits here until it is read.
        let changes = server.changes()
        await server.look(byHand: false)
        serverChanged()
        for await _ in changes {
            serverChanged()
        }
    }

    /// Newer settings may have been accepted. The first ones open the sign-in. A new server or
    /// sign-in pool ends the session, which belonged to the old one, and asks the seller to sign
    /// in again; drafts and photos stay on the device, as at any sign-out. A code asked of the
    /// old pool is dropped. A new notice or photo host changes nothing else.
    private func serverChanged() {
        guard let server else { return }
        let current = server.serverID
        let moved = current != serverID
        serverID = current
        serverNotice = server.notice
        if tokens.grant != nil, server.sessionServerID != current {
            if case let .signedIn(email) = stage {
                self.email = email
            }
            // Not revoked at the old pool, which is gone or out of reach: the session just ends.
            tokens.signOut()
            onSignOut?()
            notice = Self.serverMoved
            startOver()
            stage = Self.stage(method: method, grant: nil, server: server)
        } else if moved, !isSignedIn {
            startOver()
            stage = Self.stage(method: method, grant: nil, server: server)
        }
        if stage != .settingUp {
            stillSettingUp = false
        }
    }
}

extension Character {
    fileprivate var isASCIIDigit: Bool {
        isASCII && isNumber
    }
}

extension SignInModel.Stage {
    /// Who is signed in, or nil.
    public var signedInEmail: String? {
        if case let .signedIn(email) = self {
            email
        } else {
            nil
        }
    }
}

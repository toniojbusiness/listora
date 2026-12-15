import APIClient
import Core
import Foundation
import UIKit

/// On-phone execution (docs/features/phone-execution.md), built once at launch by
/// `AppDependencies`: the runner that takes the work Listora hands this phone, the hand-off of
/// a check to the seller, and the marketplace sessions this phone keeps.
@MainActor
public final class PhoneExecutionEnvironment {
    public let runner: PhoneRunner
    public let handOff: ChallengeHandOffModel
    public let sessions: any MarketplaceSessionStore
    /// The thrift scan's comparison lane: logged-out reads of marketplaces' public searches,
    /// in web views that hold no account (docs/features/thrift-scan.md).
    public let comparisons: WebMarketComparisons
    private let runtime: WebPhoneRuntime

    /// `configuration` names the keychain group the sessions are kept in and Listora's photo
    /// hosts, the only ones a run fetches a listing's photos from. A build that finds its server
    /// passes `photoHosts` instead: the hosts its settings file names now, read for every photo.
    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        version: AppVersion,
        configuration: AppConfiguration,
        photoHosts: (@Sendable () -> [URL])? = nil,
    ) {
        let sessions = KeychainMarketplaceSessionStore(accessGroup: configuration.phoneKeychainGroup)
        sessions.moveIntoAccessGroup()
        let builtIn = [configuration.apiBaseURL] + (configuration.mediaBaseURL.map { [$0] } ?? [])
        self.init(
            service: APIPhoneWorkService(api: apiClient),
            sessions: sessions,
            isSignedIn: { accessTokens.grant != nil },
            account: { Self.account(of: accessTokens.grant) },
            appVersion: version.marketing,
            photoHosts: photoHosts ?? { builtIn },
        )
        let account = Self.account(of: accessTokens.grant)
        let changes = accessTokens.changes()
        Task { await self.follow(changes, from: account) }
    }

    /// Who a session belongs to: its sign-in identity, or its email for a session that names
    /// none; `nil` while nobody is signed in.
    static func account(of grant: AccessGrant?) -> String? {
        grant.map { $0.identity ?? $0.email }
    }

    /// Follows the signed-in session from the account signed in at launch (`account`), for as
    /// long as the app runs.
    ///
    /// The sessions belong to the account that linked them, by its sign-in identity: signing in
    /// to another account on this phone removes them. An earlier build named the account by its
    /// email, which still names it once; a session that names no identity keeps nothing.
    ///
    /// Then, whenever the account changes (it signed out, its session ended, or another account
    /// signed in), the work of the one before stops and the device registers for the one signed
    /// in now (`accountChanged`).
    func follow(_ changes: AsyncStream<AccessGrant?>, from account: String?) async {
        var account = account
        for await grant in changes {
            if let grant {
                if let identity = grant.identity {
                    sessions.keep(onlyFor: identity, formerly: grant.email)
                } else {
                    sessions.removeAll()
                }
            }
            let now = Self.account(of: grant)
            if now != account {
                account = now
                accountChanged()
            }
        }
    }

    public init(
        service: any PhoneWorkService,
        sessions: any MarketplaceSessionStore,
        isSignedIn: @escaping @MainActor () -> Bool,
        account: @escaping @MainActor () -> String? = { nil },
        appVersion: String,
        photoHosts: @escaping @Sendable () -> [URL] = { [] },
        installationID: @escaping @Sendable () -> String = Installation.id,
    ) {
        let handOff = ChallengeHandOffModel()
        self.handOff = handOff
        self.sessions = sessions
        let runtime = WebPhoneRuntime(sessions: sessions, handOff: handOff, photoHosts: photoHosts) { have in
            // The server's runtime when it can be reached; the app's own otherwise.
            try? await service.runtime(have: have)
        }
        self.runtime = runtime
        comparisons = WebMarketComparisons { [weak runtime] in runtime?.currentSource() }
        runner = PhoneRunner(
            service: service,
            runtime: runtime,
            installationID: installationID,
            isSignedIn: isSignedIn,
            account: account,
            isAppOpen: { UIApplication.shared.applicationState == .active },
            device: {
                DeviceRegistration(
                    name: UIDevice.current.name,
                    appVersion: appVersion,
                    runtimeVersion: 0,
                    pushToken: nil,
                    pushEnvironment: nil,
                )
            },
            keepAwake: { UIApplication.shared.isIdleTimerDisabled = $0 },
        )
    }

    /// The seller signed out of Listora (`SignInModel.onSignOut`): the marketplace sessions this
    /// phone kept for them go, from the Keychain and from every web view, and the work under way
    /// for them stops. Which accounts this phone holds read only stays, for when they sign in
    /// again.
    public func signedOut() {
        sessions.removeAll()
        accountChanged()
    }

    /// The signed-in account changed: nothing of the account before acts for the next one. A
    /// check handed to the seller closes, every marketplace page goes with the session it holds
    /// (a call still running in one saves nothing), and the runner drops the runs under way and
    /// registers this device for the account signed in now.
    func accountChanged() {
        handOff.cancel()
        runtime.signedOut()
        runner.accountChanged()
    }

    /// The device's APNs token arrived (`didRegisterForRemoteNotificationsWithDeviceToken`).
    public func pushTokenArrived(_ token: Data) {
        runner.pushTokenChanged(PushEnvironmentDetector.hex(token), environment: PushEnvironmentDetector.current())
    }
}

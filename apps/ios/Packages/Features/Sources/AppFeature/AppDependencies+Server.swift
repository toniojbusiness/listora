import APIClient
import Core
import Foundation
import SignInFeature

extension AppDependencies {
    /// The configuration the app runs with and, in a build that finds its server
    /// (docs/features/server-discovery.md), its discovery. Such a build names no server: what is
    /// read once at launch gets the server of the settings file it kept, and the API client and
    /// the sign-in follow the discovery from then on.
    static func server(
        for configuration: AppConfiguration,
        _ launchOptions: DebugLaunchOptions,
    ) -> (AppConfiguration, ServerDiscovery?) {
        #if DEBUG
            DevOverrides.storeAPIBaseURL(launchOptions.apiBaseURL, for: configuration)
            let configuration = DevOverrides.applied(to: configuration)
        #endif
        let server = ServerDiscovery.live(for: configuration)
        return (configuration.serving(server?.current), server)
    }

    /// The API client: at the build's own address, or wherever the server a build found is now.
    /// A request that cannot reach that server makes the discovery look for a newer address.
    static func apiClient(
        _ configuration: AppConfiguration,
        _ server: ServerDiscovery?,
        _ accessTokens: AccessTokenStore,
    ) -> APIClient {
        guard let server else {
            return APIClient(baseURL: configuration.apiBaseURL, accessTokens: accessTokens)
        }
        return APIClient(
            server: ServerAddress(current: { server.apiBaseURL }, onUnreachable: { server.serverUnreachable() }),
            accessTokens: accessTokens,
        )
    }

    /// The session, and the sign-in that starts and follows it. In Dev, UI tests can start signed
    /// in (`LISTORA_DEV_ACCESS_TOKEN`).
    static func session(
        _ configuration: AppConfiguration,
        _ server: ServerDiscovery?,
        _ storage: any AccessGrantStorage,
        _ launchOptions: DebugLaunchOptions,
    ) -> (AccessTokenStore, SignInModel) {
        let cognito = cognitoClient(configuration, server)
        let accessTokens = AccessTokenStore(storage: storage, refresher: cognito)
        if let grant = launchOptions.accessGrant, configuration.environment == .dev {
            accessTokens.signIn(grant)
        }
        // Redeeming an invite needs no session, so the client sends no token before sign-in.
        let invites = APIInviteRedeemer(client: apiClient(configuration, server, accessTokens).client)
        let signIn = SignInModel(
            method: signInMethod(configuration, server, cognito),
            tokens: accessTokens,
            inviteRedeemer: invites,
            server: server.map(DiscoveredServer.init(discovery:)),
        )
        return (accessTokens, signIn)
    }

    /// The Cognito client of a build with a user pool app client, or of the pool the server a
    /// build found names now. The Share Extension builds the same one (ShareViewController), so
    /// either can renew the session they share.
    private static func cognitoClient(
        _ configuration: AppConfiguration,
        _ server: ServerDiscovery?,
    ) -> CognitoSignInClient? {
        if let server {
            return CognitoSignInClient(pool: { server.current.map { ($0.cognito.region, $0.cognito.clientID) } })
        }
        return configuration.cognito.map { CognitoSignInClient(region: $0.region, clientID: $0.clientID) }
    }

    /// Dev signs in with the local API's dev driver; Staging and Prod with their user pool, when
    /// the build has its app client or finds its server, and otherwise not at all.
    private static func signInMethod(
        _ configuration: AppConfiguration,
        _ server: ServerDiscovery?,
        _ cognito: CognitoSignInClient?,
    ) -> (any SignInMethod)? {
        if configuration.environment == .dev, server == nil {
            return DevSignIn(client: DevSignInClient(baseURL: configuration.apiBaseURL))
        }
        return cognito.map(EmailCodeSignIn.init(client:))
    }
}

/// Core's server discovery, as the sign-in reads it.
private struct DiscoveredServer: ServerFinder {
    let discovery: ServerDiscovery

    var serverID: String? {
        discovery.serverID
    }

    var sessionServerID: String? {
        discovery.sessionServer
    }

    var notice: String? {
        discovery.current?.notice
    }

    func sessionStarted() {
        discovery.sessionStarted()
    }

    func look(byHand: Bool) async {
        await discovery.refresh(byHand ? .manual : .foreground)
    }

    func changes() -> AsyncStream<Void> {
        // Listening starts here, not when the stream is first read, so no change is missed.
        let settings = discovery.changes()
        return AsyncStream { continuation in
            let forwarding = Task {
                for await _ in settings {
                    continuation.yield()
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in forwarding.cancel() }
        }
    }
}

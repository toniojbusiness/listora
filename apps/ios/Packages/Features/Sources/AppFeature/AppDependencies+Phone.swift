import APIClient
import Core
import PhoneExecutionFeature
import SignInFeature

extension AppDependencies {
    /// The marketplace work this phone runs (docs/features/phone-execution.md). Signing out
    /// removes the marketplace sessions it kept for the account. In a build that finds its
    /// server, the photo hosts are the ones its settings file names now.
    static func makePhone(
        _ apiClient: APIClient,
        _ accessTokens: AccessTokenStore,
        _ version: AppVersion,
        _ build: (configuration: AppConfiguration, server: ServerDiscovery?),
        _ signIn: SignInModel,
    ) -> PhoneExecutionEnvironment {
        let phone = PhoneExecutionEnvironment(
            apiClient: apiClient,
            accessTokens: accessTokens,
            version: version,
            configuration: build.configuration,
            photoHosts: build.server.map { server in { server.photoHosts } },
        )
        signIn.onSignOut = { phone.signedOut() }
        return phone
    }
}

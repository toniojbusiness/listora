import Foundation

extension ServerDiscovery {
    /// The discovery of a build that finds its server, keeping its file where the Share Extension
    /// reads it too; nil for a build with a server of its own (Dev, Staging).
    public static func live(
        for configuration: AppConfiguration,
        environment: [String: String] = ProcessInfo.processInfo.environment,
    ) -> ServerDiscovery? {
        guard let source = source(for: configuration, environment) else { return nil }
        let store = KeychainServerSettingsStore(
            accessGroup: configuration.sessionKeychainGroup,
            service: source.service,
        )
        if source.startsEmpty {
            store.save(nil)
        }
        return ServerDiscovery(configuration: source.configuration, store: store)
    }

    /// What the build finds its server with, and where it keeps the file.
    private static func source(for configuration: AppConfiguration, _ environment: [String: String]) -> Source? {
        #if DEBUG
            // A UI test turns discovery on in a Dev build, with its own address, key, and kept
            // file. Compiled into Debug builds only and honored only in Dev, so a release build
            // trusts nothing but what it was built with.
            if configuration.environment == .dev, let test = Source(testEnvironment: environment) {
                return test
            }
        #endif
        return configuration.serverDiscovery.map {
            Source(configuration: $0, service: KeychainServerSettingsStore.defaultService, startsEmpty: false)
        }
    }

    /// Fetches a settings file: https (App Transport Security refuses anything else in a release
    /// build), never from a cache, following no redirect, and nothing larger than a settings file.
    public static let fetchOverHTTPS: Fetch = { url in
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 15)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await fetchSession.data(for: request, delegate: NoRedirects.shared),
              (response as? HTTPURLResponse)?.statusCode == 200,
              data.count <= ServerSettingsVerifier.maximumFileSize
        else {
            return nil
        }
        return data
    }

    private static let fetchSession = URLSession(configuration: .ephemeral)
}

extension AppConfiguration {
    /// This configuration as the Share Extension reads it: in a build that finds its server, with
    /// the server of the file the app last kept (``serving(_:)``). The extension never fetches;
    /// the app does.
    public func withKeptServer() -> AppConfiguration {
        guard let discovery = ServerDiscovery.live(for: self) else { return self }
        return serving(discovery.current)
    }

    /// This configuration with the server `settings` name, for what reads the address once at
    /// launch. Unchanged when `settings` is nil: the address stays the one that never resolves.
    public func serving(_ settings: ServerSettings?) -> AppConfiguration {
        guard let settings else { return self }
        var served = self
        served.apiBaseURL = settings.apiBaseURL
        served.mediaBaseURL = settings.mediaBaseURL
        served.cognito = settings.cognito
        return served
    }
}

/// Refuses every redirect of a settings fetch: the file is at the address the build names.
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    static let shared = NoRedirects()

    func urlSession(
        _: URLSession,
        task _: URLSessionTask,
        willPerformHTTPRedirection _: HTTPURLResponse,
        newRequest _: URLRequest,
    ) async -> URLRequest? {
        nil
    }
}

private struct Source {
    let configuration: ServerDiscoveryConfiguration
    /// The Keychain service the kept file is under.
    let service: String
    let startsEmpty: Bool
}

#if DEBUG
    extension Source {
        /// `LISTORA_SERVER_DISCOVERY_URL=<address>` with `LISTORA_SERVER_DISCOVERY_KEY=<public key>`:
        /// a Dev build finds its server like a release build, from the test's address and key,
        /// and keeps the file apart from a release build's. `LISTORA_SERVER_DISCOVERY_RESET=1`
        /// starts with no kept file.
        init?(testEnvironment environment: [String: String]) {
            guard let url = environment["LISTORA_SERVER_DISCOVERY_URL"].flatMap(URL.init(string:)),
                  let key = environment["LISTORA_SERVER_DISCOVERY_KEY"].flatMap({ Data(base64Encoded: $0) }),
                  let configuration = try? ServerDiscoveryConfiguration(
                      urls: [url],
                      publicKeys: [key],
                      allowsLocalHTTP: true,
                  )
            else {
                return nil
            }
            self.configuration = configuration
            service = KeychainServerSettingsStore.defaultService + ".ui-test"
            startsEmpty = environment["LISTORA_SERVER_DISCOVERY_RESET"] == "1"
        }
    }
#endif

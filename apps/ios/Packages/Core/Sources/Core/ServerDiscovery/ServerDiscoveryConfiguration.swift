import Foundation

/// What a build that finds its server is built with (docs/features/server-discovery.md): the
/// addresses it fetches the signed settings file from, and the public keys it trusts to have
/// signed it. These are the only trust roots. Set in the xcconfig (`SERVER_DISCOVERY_URLS`,
/// `SERVER_DISCOVERY_PUBLIC_KEYS`), each a list separated by spaces.
public struct ServerDiscoveryConfiguration: Equatable, Sendable {
    /// Tried in order.
    public let urls: [URL]
    /// Ed25519 public keys, 32 bytes each. More than one lets a later build add a spare.
    public let publicKeys: [Data]

    /// What `AppConfiguration.apiBaseURL` reads before the app has accepted any settings file: a
    /// reserved name that never resolves, so nothing is ever sent anywhere by mistake.
    public static let unknownServer = URL(string: "https://setup.listora.invalid") ?? URL(filePath: "/")

    /// `allowsLocalHTTP`: a UI test serves the file from the test runner, on this Mac.
    public init(urls: [URL], publicKeys: [Data], allowsLocalHTTP: Bool = false) throws(ConfigurationError) {
        let urlsKey = AppConfiguration.InfoKey.serverDiscoveryURLs
        let keysKey = AppConfiguration.InfoKey.serverDiscoveryPublicKeys
        guard !urls.isEmpty else { throw .missing(key: urlsKey) }
        for url in urls {
            let isLocal = allowsLocalHTTP && url.host() == "127.0.0.1"
            try AppConfiguration.validate(url, key: urlsKey, allowsInsecureHTTP: isLocal)
        }
        guard !publicKeys.isEmpty else { throw .missing(key: keysKey) }
        guard publicKeys.allSatisfy({ $0.count == 32 }) else {
            throw .invalid(key: keysKey, reason: "must be Ed25519 public keys, 32 bytes each in base64")
        }
        self.urls = urls
        self.publicKeys = publicKeys
    }

    /// Reads the build's lists. `urls` and `keys` are the Info.plist values, nil when left empty;
    /// a build with no address has its own server, and this is nil.
    init?(urls: String?, keys: String?) throws(ConfigurationError) {
        guard let urls else { return nil }
        let parsedURLs = urls.split(separator: " ").map { URL(string: String($0)) }
        guard !parsedURLs.contains(nil) else {
            throw .invalid(key: AppConfiguration.InfoKey.serverDiscoveryURLs, reason: "must be https addresses")
        }
        let parsedKeys = (keys ?? "").split(separator: " ").map { Data(base64Encoded: String($0)) ?? Data() }
        try self.init(urls: parsedURLs.compactMap(\.self), publicKeys: parsedKeys)
    }
}

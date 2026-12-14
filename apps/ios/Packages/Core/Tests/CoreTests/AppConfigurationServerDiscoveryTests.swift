import Core
import Foundation
import Testing

struct AppConfigurationServerDiscoveryTests {
    private static let address = "https://raw.githubusercontent.com/example/listora/app-config/prod.json"

    private func info(
        discoveryURLs: String? = address,
        keys: String? = nil,
        apiBaseURL: String? = nil,
        cognitoClientID: String? = nil,
    ) throws -> [String: Any] {
        var info: [String: Any] = [
            AppConfiguration.InfoKey.environment: "prod",
            AppConfiguration.InfoKey.appGroup: "group.com.listora.app",
            AppConfiguration.InfoKey.sessionKeychainGroup: "group.com.listora.app",
            AppConfiguration.InfoKey.cognitoRegion: "",
        ]
        info[AppConfiguration.InfoKey.serverDiscoveryURLs] = discoveryURLs
        info[AppConfiguration.InfoKey.serverDiscoveryPublicKeys] = try keys
            ?? SettingsFile.publicKey().base64EncodedString()
        info[AppConfiguration.InfoKey.apiBaseURL] = apiBaseURL
        info[AppConfiguration.InfoKey.cognitoClientID] = cognitoClientID
        return info
    }

    @Test
    func `a build that finds its server names none, and starts from the address that never resolves`() throws {
        let config = try AppConfiguration(infoDictionary: info())
        #expect(config.serverDiscovery?.urls.map(\.absoluteString) == [Self.address])
        #expect(try config.serverDiscovery?.publicKeys == [SettingsFile.publicKey()])
        #expect(config.apiBaseURL == ServerDiscoveryConfiguration.unknownServer)
        #expect(config.apiBaseURL.host() == "setup.listora.invalid")
        #expect(config.cognito == nil)
        #expect(config.mediaBaseURL == nil)
    }

    @Test
    func `the lists take several addresses and keys, for a custom domain or a spare key later`() throws {
        let spare = try SettingsFile.publicKey(seed: SettingsFile.otherSeed).base64EncodedString()
        let config = try AppConfiguration(infoDictionary: info(
            discoveryURLs: "\(Self.address)  https://config.listora.example/prod.json",
            keys: "\(SettingsFile.publicKey().base64EncodedString()) \(spare)",
        ))
        #expect(config.serverDiscovery?.urls.count == 2)
        #expect(config.serverDiscovery?.publicKeys.count == 2)
    }

    @Test
    func `a build with a server of its own has no discovery`() throws {
        let config = try AppConfiguration(infoDictionary: info(
            discoveryURLs: "",
            keys: "",
            apiBaseURL: "https://api.staging.example.com",
        ))
        #expect(config.serverDiscovery == nil)
        #expect(config.apiBaseURL == URL(string: "https://api.staging.example.com"))
        // Without discovery the API address is still required.
        #expect(throws: ConfigurationError.missing(key: "ListoraAPIBaseURL")) {
            try AppConfiguration(infoDictionary: info(discoveryURLs: "$(SERVER_DISCOVERY_URLS)", keys: ""))
        }
    }

    @Test
    func `a build that finds its server may not also bake in an address or a sign-in client`() throws {
        #expect(throws: ConfigurationError.self) {
            try AppConfiguration(infoDictionary: info(apiBaseURL: "https://api.example.com"))
        }
        #expect(throws: ConfigurationError.self) {
            try AppConfiguration(infoDictionary: info(cognitoClientID: "abc123"))
        }
    }

    @Test
    func `the addresses must be https and the keys Ed25519 public keys`() throws {
        #expect(throws: ConfigurationError.invalid(
            key: "ListoraServerDiscoveryURLs",
            reason: "must use https outside Dev",
        )) {
            try AppConfiguration(infoDictionary: info(discoveryURLs: "http://config.listora.example/prod.json"))
        }
        #expect(throws: ConfigurationError.missing(key: "ListoraServerDiscoveryPublicKeys")) {
            try AppConfiguration(infoDictionary: info(keys: ""))
        }
        for key in ["not-base64!", Data(repeating: 1, count: 31).base64EncodedString()] {
            #expect(throws: ConfigurationError.self) { try AppConfiguration(infoDictionary: info(keys: key)) }
        }
    }

    @Test
    func `the kept file's server fills in what is read once at launch`() throws {
        let config = try AppConfiguration(infoDictionary: info())
        #expect(config.serving(nil) == config)
        let settings = try ServerSettingsVerifier(publicKeys: [SettingsFile.publicKey()])
            .verify(SettingsFile.signed())
        let served = config.serving(settings)
        #expect(served.apiBaseURL == URL(string: "https://api.listora.example"))
        #expect(served.mediaBaseURL == URL(string: "https://media.listora.example"))
        #expect(served.cognito?.clientID == "1example23456789")
        #expect(served.serverDiscovery == config.serverDiscovery)
    }
}

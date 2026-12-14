import Foundation

/// Where the server is and how to sign in, as a signed settings file says
/// (docs/features/server-discovery.md). A release build carries no server address of its own: it
/// reads these from the last file it accepted. Nothing here is a secret; the sign-in pool's app
/// client is a public one.
public struct ServerSettings: Equatable, Sendable {
    /// Rises with every file. The app never goes back to a lower one.
    public let sequence: Int
    public let apiBaseURL: URL
    /// Where the API's listing photos are served from when not from the API itself.
    public let mediaBaseURL: URL?
    /// The sign-in pool's region and app client.
    public let cognito: CognitoConfiguration
    public let userPoolID: String
    /// Plain words for the seller, shown on the sign-in screen.
    public let notice: String?

    public init(
        sequence: Int,
        apiBaseURL: URL,
        mediaBaseURL: URL? = nil,
        cognito: CognitoConfiguration,
        userPoolID: String,
        notice: String? = nil,
    ) throws(ServerSettingsError) {
        guard sequence >= 1 else { throw .invalid("sequence") }
        try Self.requireHTTPS(apiBaseURL, "apiBaseURL")
        if let mediaBaseURL {
            try Self.requireHTTPS(mediaBaseURL, "mediaBaseURL")
        }
        let poolPrefix = cognito.region + "_"
        guard userPoolID.hasPrefix(poolPrefix),
              userPoolID.dropFirst(poolPrefix.count).wholeMatch(of: /[0-9A-Za-z]{1,55}/) != nil
        else {
            throw .invalid("signIn.userPoolId")
        }
        let notice = notice?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (notice?.count ?? 0) <= Self.maximumNoticeLength else { throw .invalid("notice") }
        self.sequence = sequence
        self.apiBaseURL = apiBaseURL
        self.mediaBaseURL = mediaBaseURL
        self.cognito = cognito
        self.userPoolID = userPoolID
        self.notice = notice?.isEmpty == false ? notice : nil
    }

    /// The seller's notice is one or two sentences.
    public static let maximumNoticeLength = 500

    /// What a signed-in session belongs to: the API and the sign-in pool's app client. A session
    /// started with one server is no use to another, so when this changes the seller signs in
    /// again. The photo host and the notice may change under a session.
    public var identity: String {
        [apiBaseURL.absoluteString, cognito.region, userPoolID, cognito.clientID].joined(separator: " ")
    }

    private static func requireHTTPS(_ url: URL, _ field: String) throws(ServerSettingsError) {
        do {
            try AppConfiguration.validate(url, key: field, allowsInsecureHTTP: false)
        } catch {
            throw .invalid(field)
        }
    }
}

extension ServerSettings {
    /// Reads a settings file's payload. Anything missing or out of form refuses the whole file.
    init(payload: Data) throws(ServerSettingsError) {
        guard let payload = try? JSONDecoder().decode(Payload.self, from: payload) else { throw .unreadable }
        guard let apiBaseURL = URL(string: payload.apiBaseURL) else { throw .invalid("apiBaseURL") }
        var mediaBaseURL: URL?
        if let media = payload.mediaBaseURL {
            guard let url = URL(string: media) else { throw .invalid("mediaBaseURL") }
            mediaBaseURL = url
        }
        let cognito: CognitoConfiguration
        do {
            cognito = try CognitoConfiguration(region: payload.signIn.region, clientID: payload.signIn.clientId)
        } catch {
            throw .invalid("signIn")
        }
        try self.init(
            sequence: payload.sequence,
            apiBaseURL: apiBaseURL,
            mediaBaseURL: mediaBaseURL,
            cognito: cognito,
            userPoolID: payload.signIn.userPoolId,
            notice: payload.notice,
        )
    }

    /// The payload as the tool writes it (scripts/app-config/settings.ts).
    private struct Payload: Decodable {
        struct SignIn: Decodable {
            let region: String
            let userPoolId: String
            let clientId: String
        }

        let sequence: Int
        let apiBaseURL: String
        let mediaBaseURL: String?
        let signIn: SignIn
        let notice: String?
    }
}

/// Why a settings file was refused. It names the field at fault, never its value.
public enum ServerSettingsError: Error, Equatable, Sendable {
    /// Not a settings file of the layout this app reads.
    case unreadable
    /// No public key built into the app made the signature.
    case badSignature
    /// Signed, but a value is missing or out of form (plain http, for one).
    case invalid(String)
}

import Foundation
import ListoraAPI
import OpenAPIRuntime
import OpenAPIURLSession

/// The Listora API client: the `Client` generated from the OpenAPI contract
/// (`packages/api-contract`), sending requests over URLSession with the signed-in session's bearer
/// token.
///
/// Call operations on ``client``. Every POST takes an `Idempotency-Key`, reused on every retry of
/// the same action, and every failure converts to ``APIFailure``.
///
/// A read made inside ``OfflineRead/saved(isolation:_:)`` is kept on the device and answered from
/// there when the server cannot be reached (docs/features/offline.md).
public struct APIClient: Sendable {
    public let client: Client
    private let server: ServerAddress

    /// Where requests go now.
    public var baseURL: URL {
        server.url()
    }

    /// - Parameter savedAnswers: Where the reads that opted in are kept for when there is no
    ///   connection; the app's own store unless a test passes its own, or nil for none. The store
    ///   follows `accessTokens`: it keeps one account's answers and erases them at sign-out.
    public init(
        baseURL: URL,
        accessTokens: any AccessTokenProvider,
        session: URLSession = .shared,
        savedAnswers: SavedAnswerStore? = .onDevice,
    ) {
        self.init(
            server: ServerAddress(baseURL),
            accessTokens: accessTokens,
            session: session,
            savedAnswers: savedAnswers,
        )
    }

    /// A client that asks `server` where the API is for every request (``ServerAddress``).
    public init(
        server: ServerAddress,
        accessTokens: any AccessTokenProvider,
        session: URLSession = .shared,
        savedAnswers: SavedAnswerStore? = .onDevice,
    ) {
        self.init(
            server: server,
            accessTokens: accessTokens,
            session: session,
            savedAnswers: savedAnswers,
            patience: OfflineRead.patience,
        )
    }

    /// `patience` is how long a read with a copy on the device waits for the server.
    init(
        baseURL: URL,
        accessTokens: any AccessTokenProvider,
        session: URLSession,
        savedAnswers: SavedAnswerStore?,
        patience: Duration,
    ) {
        self.init(
            server: ServerAddress(baseURL),
            accessTokens: accessTokens,
            session: session,
            savedAnswers: savedAnswers,
            patience: patience,
        )
    }

    init(
        server: ServerAddress,
        accessTokens: any AccessTokenProvider,
        session: URLSession,
        savedAnswers: SavedAnswerStore?,
        patience: Duration,
    ) {
        self.server = server
        var middlewares: [any ClientMiddleware] = [
            BearerAuthMiddleware(accessTokens: accessTokens),
            CompressionOptInMiddleware(),
            TypedRemovalMiddleware(),
            // Innermost: it sees the transport's own failure, before an answer from the device
            // stands in for it.
            UnreachableServerMiddleware(server: server),
        ]
        if let savedAnswers {
            savedAnswers.follow(accessTokens)
            // Outside the token: an answer from the device needs none.
            middlewares.insert(
                SavedAnswersMiddleware(store: savedAnswers, accessTokens: accessTokens, patience: patience),
                at: 0,
            )
        }
        // Outermost: every other middleware sees the address in force now.
        middlewares.insert(ServerAddressMiddleware(server: server), at: 0)
        client = Client(
            serverURL: server.url(),
            configuration: Configuration(dateTranscoder: ISO8601Timestamps()),
            transport: URLSessionTransport(configuration: .init(session: session)),
            middlewares: middlewares,
        )
    }
}

/// Reads and writes the contract's `Timestamp` (RFC 3339 in UTC). The server sends fractional
/// seconds (`2026-10-24T12:00:00.000Z`), which the runtime's default transcoder rejects, so this
/// accepts timestamps with or without them and writes them with milliseconds.
struct ISO8601Timestamps: DateTranscoder {
    private static let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let whole = Date.ISO8601FormatStyle()

    func encode(_ date: Date) throws -> String {
        Self.fractional.format(date)
    }

    func decode(_ string: String) throws -> Date {
        if let date = try? Self.fractional.parse(string) {
            return date
        }
        return try Self.whole.parse(string)
    }
}

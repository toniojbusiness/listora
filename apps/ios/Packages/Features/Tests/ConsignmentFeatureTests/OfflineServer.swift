import APIClient
import Foundation
import Synchronization

/// The Listora server as an offline test sees it (docs/features/offline.md): it answers a `GET`
/// of a path with a contract value as JSON, and its connection can be cut. Between a model and
/// this server stand the real things: the feature's service, the generated client, URLSession,
/// and the saved answers in a folder of the test's own. The same file serves each feature's
/// tests, as a feature's tests share no code with another's.
final class OfflineServer: Sendable {
    private struct State {
        var answers: [String: Data] = [:]
        var isCut = false
        var requests: [String] = []
    }

    let tokens: AccessTokenStore
    let api: APIClient
    private let host = "offline-\(UUID().uuidString.lowercased()).listora.test"
    private let directory = FileManager.default.temporaryDirectory
        .appending(path: "offline-server-\(UUID().uuidString)", directoryHint: .isDirectory)
    private let state = Mutex(State())

    init() {
        tokens = AccessTokenStore(storage: InMemoryAccessGrantStorage(Self.session(of: "seller-1")))
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [OfflineServerProtocol.self]
        guard let url = URL(string: "https://\(host)") else { preconditionFailure("a valid test URL") }
        api = APIClient(
            baseURL: url,
            accessTokens: tokens,
            session: URLSession(configuration: configuration),
            savedAnswers: SavedAnswerStore(directory: directory),
        )
        OfflineServerProtocol.register(host) { [weak self] request in self?.reply(to: request) ?? .unreachable }
    }

    deinit {
        OfflineServerProtocol.unregister(host)
        try? FileManager.default.removeItem(at: directory)
    }

    /// From now on a `GET` of `path` is answered with `value`: the page after `cursor`, or with
    /// no cursor the first page, or what is not paged, under any other query.
    func answer(_ path: String, cursor: String? = nil, with value: some Encodable) {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let body = try? encoder.encode(value) else { preconditionFailure("an encodable answer") }
        state.withLock { $0.answers[Self.key(path, cursor: cursor)] = body }
    }

    /// The same, with the answer's JSON written out.
    func answer(_ path: String, cursor: String? = nil, json: String) {
        state.withLock { $0.answers[Self.key(path, cursor: cursor)] = Data(json.utf8) }
    }

    private static func key(_ path: String, cursor: String?) -> String {
        cursor.map { "\(path)?cursor=\($0)" } ?? path
    }

    /// No connection: nothing reaches the server until ``restoreConnection()``.
    func cutConnection() {
        state.withLock { $0.isCut = true }
    }

    func restoreConnection() {
        state.withLock { $0.isCut = false }
    }

    /// The paths asked of the server while it could be reached, in order.
    var requests: [String] {
        state.withLock(\.requests)
    }

    /// A session of the account `subject`, as a sign-in names it: a token with an issuer and a
    /// subject, which is what the saved answers are kept under.
    static func session(of subject: String) -> AccessGrant {
        func encoded(_ object: [String: String]) -> String {
            let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data()
            return data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }
        let token = [
            encoded(["alg": "HS256", "typ": "JWT"]),
            encoded(["iss": "listora-test", "sub": subject]),
            "c2lnbmF0dXJl",
        ].joined(separator: ".")
        return AccessGrant(accessToken: token, expiresAt: .distantFuture, email: "\(subject)@listora.test")
    }

    private func reply(to request: URLRequest) -> OfflineServerProtocol.Reply {
        state.withLock { state in
            guard !state.isCut, let url = request.url else { return .unreachable }
            let path = url.path()
            state.requests.append(path)
            let cursor = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first { $0.name == "cursor" }?.value
            guard request.httpMethod == "GET", let body = state.answers[Self.key(path, cursor: cursor)] else {
                let missing = #"{"error":{"code":"not_found","message":"Not found.","retryable":false,"#
                    + #""requestId":"req-test"}}"#
                return .answer(404, Data(missing.utf8))
            }
            return .answer(200, body)
        }
    }
}

/// Routes a test's requests to its ``OfflineServer`` by host, so tests run side by side.
private final class OfflineServerProtocol: URLProtocol, @unchecked Sendable {
    enum Reply {
        case answer(Int, Data)
        case unreachable
    }

    typealias Handler = @Sendable (URLRequest) -> Reply

    private static let handlers = Mutex<[String: Handler]>([:])

    static func register(_ host: String, _ handler: @escaping Handler) {
        handlers.withLock { $0[host] = handler }
    }

    static func unregister(_ host: String) {
        handlers.withLock { $0[host] = nil }
    }

    override static func canInit(with request: URLRequest) -> Bool {
        guard let host = request.url?.host() else { return false }
        return handlers.withLock { $0[host] != nil }
    }

    override static func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        guard let url = request.url, let host = url.host(), let handler = Self.handlers.withLock({ $0[host] })
        else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotFindHost))
            return
        }
        switch handler(request) {
        case .unreachable:
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
        case let .answer(status, body):
            guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: [
                "Content-Type": "application/json; charset=utf-8",
            ]) else { return }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {}
}

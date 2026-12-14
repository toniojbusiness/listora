import Foundation
import ListoraAPI
import Synchronization
@testable import APIClient

/// A server for the offline tests: each host answers as its test says, or cannot be reached.
final class ServerStub: URLProtocol, @unchecked Sendable {
    enum Reply {
        case answer(Int, String)
        /// No answer: the connection is down.
        case unreachable(URLError.Code)
        /// No answer for as long as the request waits: a connection too weak to carry it.
        case silence
    }

    typealias Handler = @Sendable (URLRequest) -> Reply

    private static let handlers = Mutex<[String: Handler]>([:])

    static func answer(host: String, with handler: @escaping Handler) {
        handlers.withLock { $0[host] = handler }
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
        else { return }
        switch handler(request) {
        case let .answer(status, body):
            guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: [
                "Content-Type": "application/json; charset=utf-8",
            ]) else { return }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        case let .unreachable(code):
            client?.urlProtocol(self, didFailWithError: URLError(code))
        case .silence:
            break
        }
    }

    override func stopLoading() {}
}

/// The Listora server as one test sees it: its own host, its own folder of saved answers, and a
/// connection the test cuts and restores.
final class OfflineWorld: Sendable {
    let host = "offline-\(UUID().uuidString.lowercased()).listora.test"
    let directory = FileManager.default.temporaryDirectory
        .appending(path: "saved-answers-\(UUID().uuidString)", directoryHint: .isDirectory)
    let store: SavedAnswerStore
    let tokens: AccessTokenStore
    /// Every request the server was sent, as `METHOD path`.
    let requests = Mutex<[String]>([])
    private let connected = Mutex(true)
    private let reply: Mutex<@Sendable (URLRequest) -> ServerStub.Reply>

    init(
        signedInAs grant: AccessGrant? = .seller("seller-1"),
        refresher: (any AccessGrantRefresher)? = nil,
        now: @escaping @Sendable () -> Date = Date.init,
    ) {
        store = SavedAnswerStore(directory: directory, now: now)
        tokens = AccessTokenStore(storage: InMemoryAccessGrantStorage(grant), refresher: refresher, now: now)
        reply = Mutex { _ in .answer(200, OfflineWorld.clients(toSort: 0)) }
        ServerStub.answer(host: host) { [weak self] request in
            guard let self, connected.withLock({ $0 }) else { return .unreachable(.notConnectedToInternet) }
            requests.withLock { $0.append("\(request.httpMethod ?? "") \(request.url?.path() ?? "")") }
            return reply.withLock { $0 }(request)
        }
    }

    deinit {
        try? FileManager.default.removeItem(at: directory)
    }

    /// A client of this server. `patience` is how long a read with a copy waits for the server.
    func api(patience: Duration = .seconds(30), keeping: Bool = true) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ServerStub.self]
        guard let url = URL(string: "https://\(host)") else { preconditionFailure("a valid test URL") }
        return APIClient(
            baseURL: url,
            accessTokens: tokens,
            session: URLSession(configuration: configuration),
            savedAnswers: keeping ? store : nil,
            patience: patience,
        )
    }

    func cutConnection() {
        connected.withLock { $0 = false }
    }

    func restoreConnection() {
        connected.withLock { $0 = true }
    }

    func answer(_ reply: @escaping @Sendable (URLRequest) -> ServerStub.Reply) {
        self.reply.withLock { $0 = reply }
    }

    /// The server's `listClients` answer with `toSort` items waiting to be sorted: a number a
    /// test changes to tell one answer from the next.
    static func clients(toSort: Int) -> String {
        #"{"data":[],"unsortedItemCount":\#(toSort),"ownItemCount":0}"#
    }

    /// The server's error answer, as the contract shapes it.
    static func failure(code: String, message: String) -> String {
        #"{"error":{"code":"\#(code)","message":"\#(message)","retryable":false,"requestId":"req-1"}}"#
    }

    /// Every file the store keeps, by its path under the store's folder.
    var files: [String] {
        (FileManager.default.subpaths(atPath: directory.path) ?? []).sorted()
    }

    /// The files that hold an answer (the rest are folders).
    var answerFiles: [URL] {
        files.map { directory.appending(path: $0) }.filter { url in
            (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
        }
    }
}

/// How many items wait to be sorted, read through the generated client: the test's read.
func itemsToSort(_ api: APIClient) async throws(APIFailure) -> Int {
    let output: Operations.ListClients.Output
    do {
        output = try await api.client.listClients()
    } catch {
        throw APIFailure(error)
    }
    switch output {
    case let .ok(response):
        do {
            return try Int(response.body.json.unsortedItemCount)
        } catch {
            throw APIFailure(error)
        }
    case let .default(statusCode, response):
        throw APIFailure(statusCode: statusCode, response: response)
    }
}

extension AccessGrant {
    /// A session of the account `subject`, as a sign-in names it (a token with an issuer and a
    /// subject); `token` tells two tokens of one session apart.
    static func seller(
        _ subject: String,
        token: String = "1",
        expiresAt: Date = .distantFuture,
        refreshToken: String? = nil,
    ) -> AccessGrant {
        func encoded(_ object: [String: Any]) -> String {
            let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data()
            return data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }
        let header = encoded(["alg": "HS256", "typ": "JWT"])
        let claims = encoded(["iss": "listora-test", "sub": subject, "jti": token])
        return AccessGrant(
            accessToken: "\(header).\(claims).c2lnbmF0dXJl",
            expiresAt: expiresAt,
            email: "\(subject)@listora.test",
            refreshToken: refreshToken,
        )
    }
}

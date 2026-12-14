import Foundation
import HTTPTypes
import OpenAPIRuntime
import Synchronization
import Testing
@testable import APIClient

/// A build that finds its server (docs/features/server-discovery.md): requests go to the address
/// in force when each is sent, and a request that could not connect is reported.
struct ServerAddressTests {
    private let address = Locked(URL(string: "https://setup.listora.invalid") ?? URL(filePath: "/"))
    private let unreachable = Locked(0)

    private var server: ServerAddress {
        ServerAddress(
            current: { [address] in address.value },
            onUnreachable: { [unreachable] in unreachable.change { $0 += 1 } },
        )
    }

    /// Sends a request through the two middlewares, in the client's order; `transport` answers,
    /// or throws as the runtime does.
    private func send(
        _ transport: @escaping @Sendable () throws -> HTTPResponse.Status = { .ok },
    ) async throws -> URL {
        let sentTo = Mutex<URL?>(nil)
        let server = server
        let request = HTTPRequest(method: .get, scheme: nil, authority: nil, path: "/v1/items")
        _ = try await ServerAddressMiddleware(server: server).intercept(
            request,
            body: nil,
            baseURL: URL(filePath: "/"),
            operationID: "listItems",
        ) { request, body, url in
            try await UnreachableServerMiddleware(server: server).intercept(
                request,
                body: body,
                baseURL: url,
                operationID: "listItems",
            ) { _, _, url in
                sentTo.withLock { $0 = url }
                return try (HTTPResponse(status: transport()), nil)
            }
        }
        return try #require(sentTo.withLock { $0 })
    }

    /// A request whose transport fails with `code`, as the runtime hands it to a middleware.
    private func failing(_ code: URLError.Code) async {
        let failure = ClientError(
            operationID: "listItems",
            operationInput: "",
            causeDescription: "",
            underlyingError: URLError(code),
        )
        await #expect(throws: ClientError.self) {
            _ = try await send { throw failure }
        }
    }

    @Test
    func `each request goes to the address in force when it is sent`() async throws {
        #expect(try await send().host() == "setup.listora.invalid")
        let moved = try #require(URL(string: "https://api.listora.example"))
        address.change { $0 = moved }
        #expect(try await send() == moved)
        #expect(unreachable.value == 0)
    }

    @Test
    func `a request that could not connect is reported, an answer of any status is not`() async throws {
        for code in [URLError.Code.cannotFindHost, .cannotConnectToHost, .timedOut, .secureConnectionFailed] {
            await failing(code)
        }
        #expect(unreachable.value == 4)
        _ = try await send { .internalServerError }
        _ = try await send { .unauthorized }
        await failing(.cancelled)
        #expect(unreachable.value == 4, "the server answered, or the app gave up itself")
    }

    @Test
    func `the client reads its address from the server each time`() throws {
        let tokens = AccessTokenStore(storage: InMemoryAccessGrantStorage())
        let client = APIClient(server: server, accessTokens: tokens)
        #expect(client.baseURL.host() == "setup.listora.invalid")
        let moved = try #require(URL(string: "https://api.listora.example"))
        address.change { $0 = moved }
        #expect(client.baseURL == moved)
    }
}

/// The sign-in pool of a build that finds its server: none until it has learned one, then the one
/// in force when each call is made.
struct CognitoPoolTests {
    private let first = "test-\(UUID().uuidString.lowercased())"
    private let second = "test-\(UUID().uuidString.lowercased())"

    private func clientID(of request: URLRequest) -> String {
        let data = request.httpBodyStream.map { stream in
            stream.open()
            defer { stream.close() }
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                guard count > 0 else { break }
                data.append(buffer, count: count)
            }
            return data
        } ?? request.httpBody ?? Data()
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return body?["ClientId"] as? String ?? ""
    }

    @Test
    func `signs in with the pool in force now, and with none until there is one`() async throws {
        let pool = Locked<CognitoSignInClient.Pool?>(nil)
        let asked = Locked<[String]>([])
        for region in [first, second] {
            DevAuthStub.answer(host: "cognito-idp.\(region).amazonaws.com") { request in
                asked.change { $0.append("\(region) \(clientID(of: request))") }
                return (200, #"{"ChallengeName":"EMAIL_OTP","Session":"s","ChallengeParameters":{}}"#)
            }
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [DevAuthStub.self]
        let client = CognitoSignInClient(
            pool: { pool.value },
            session: URLSession(configuration: configuration),
        )

        let failure = await #expect(throws: APIFailure.self) { try await client.requestCode(email: "o@e.com") }
        #expect(failure?.code == "service_unavailable")
        #expect(failure?.retryable == true)
        #expect(failure?.isUnauthenticated == false, "a session is not ended by a pool not yet known")

        pool.change { $0 = (first, "client-1") }
        _ = try await client.requestCode(email: "o@e.com")
        pool.change { $0 = (second, "client-2") }
        _ = try await client.requestCode(email: "o@e.com")
        #expect(asked.value == ["\(first) client-1", "\(second) client-2"])
    }
}

/// A value tests change from the closures they hand out.
private final class Locked<Value: Sendable>: Sendable {
    private let state: Mutex<Value>

    init(_ value: Value) {
        state = Mutex(value)
    }

    var value: Value {
        state.withLock { $0 }
    }

    func change(_ change: (inout Value) -> Void) {
        state.withLock { change(&$0) }
    }
}

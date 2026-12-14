import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Where the Listora API is, asked for on every request. A build with a server of its own always
/// answers the same address. A build that finds its server (docs/features/server-discovery.md)
/// answers the one it last learned, so requests follow the server when it moves, and hears when
/// a request could not reach it, which is when it looks for a newer address.
public struct ServerAddress: Sendable {
    let url: @Sendable () -> URL
    let unreachable: @Sendable () -> Void

    /// An address that never changes.
    public init(_ url: URL) {
        self.init(current: { url }, onUnreachable: {})
    }

    /// `current` is read for every request; `onUnreachable` runs when one could not connect.
    public init(current: @escaping @Sendable () -> URL, onUnreachable: @escaping @Sendable () -> Void) {
        url = current
        unreachable = onUnreachable
    }
}

/// Sends each request to the address in force now. It is the outermost middleware, so the
/// others (the answers kept on the device among them) see that address too.
struct ServerAddressMiddleware: ClientMiddleware {
    let server: ServerAddress

    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL _: URL,
        operationID _: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?),
    ) async throws -> (HTTPResponse, HTTPBody?) {
        try await next(request, body, server.url())
    }
}

/// Reports a request that could not connect. It is the innermost middleware, so it sees the
/// transport's own failure even when an answer kept on the device then stands in for it.
struct UnreachableServerMiddleware: ClientMiddleware {
    let server: ServerAddress

    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID _: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?),
    ) async throws -> (HTTPResponse, HTTPBody?) {
        do {
            return try await next(request, body, baseURL)
        } catch {
            // The transport's failure arrives wrapped in the runtime's ClientError.
            let cause = (error as? ClientError)?.underlyingError ?? error
            if let cause = cause as? URLError, cause.code != .cancelled {
                server.unreachable()
            }
            throw error
        }
    }
}

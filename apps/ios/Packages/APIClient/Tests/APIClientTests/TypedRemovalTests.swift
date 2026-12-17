import Foundation
import HTTPTypes
import OpenAPIRuntime
import Synchronization
import Testing
@testable import APIClient

/// The word the seller typed before a removal goes with the removal's own changes
/// (`Listora-Confirm`), and with nothing else.
struct TypedRemovalTests {
    /// Sends one request through the middleware and answers the word it carried, if any.
    private static func wordSent(_ method: HTTPRequest.Method) async throws -> String? {
        let sent = Mutex<HTTPRequest?>(nil)
        _ = try await TypedRemovalMiddleware().intercept(
            HTTPRequest(method: method, scheme: "https", authority: "api.test", path: "/v1/listings/1/end"),
            body: nil,
            baseURL: URL(filePath: "/"),
            operationID: "endListing",
        ) { request, _, _ in
            sent.withLock { $0 = request }
            return (HTTPResponse(status: .accepted), nil)
        }
        return try #require(sent.withLock { $0 }).headerFields[TypedRemovalMiddleware.header]
    }

    @Test
    func `a change made outside a confirmed removal carries no word`() async throws {
        #expect(TypedRemoval.word == nil)
        #expect(try await Self.wordSent(.post) == nil)
        #expect(try await Self.wordSent(.delete) == nil)
    }

    @Test
    func `the changes a confirmed removal makes carry the word she typed, and its reads do not`() async throws {
        let sent = try await TypedRemoval.confirmed(with: "remove") {
            try await [
                Self.wordSent(.post),
                Self.wordSent(.delete),
                Self.wordSent(.put),
                Self.wordSent(.get),
            ]
        }
        #expect(sent == ["remove", "remove", "remove", nil])
        // Once the removal is over, the word is gone.
        #expect(try await Self.wordSent(.post) == nil)
    }

    @Test
    func `a task started by a confirmed tap carries the word, and a task started after it does not`() async throws {
        // A button's tap runs outside any task: the word is bound around what the tap starts.
        let (confirmed, later) = await withCheckedContinuation { (continuation: CheckedContinuation<
            (Task<String?, any Error>, Task<String?, any Error>), Never,
        >) in
            DispatchQueue.global().async {
                let confirmed = TypedRemoval.confirmed(with: "remove") {
                    Task { try await Self.wordSent(.post) }
                }
                let later = Task { try await Self.wordSent(.post) }
                continuation.resume(returning: (confirmed, later))
            }
        }
        #expect(try await confirmed.value == "remove")
        #expect(try await later.value == nil)
    }
}

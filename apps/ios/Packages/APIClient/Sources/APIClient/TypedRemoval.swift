import Foundation
import HTTPTypes
import OpenAPIRuntime

/// The word the seller typed before a removal. The server ends a listing on a shop, or deletes an
/// item, a shop's link, a client, or the account, only for a request that carries it
/// (`Listora-Confirm`, the server's `CONFIRM_HEADER`): a request without it is answered with a
/// sentence that says what would happen, and changes nothing.
///
/// The app binds the word around what a confirmed removal does (`RemovalConfirmation` in
/// DesignSystem, wired in AppFeature), so the removal's requests carry it, and so do those of the
/// tasks it starts. Nothing else sends it.
public enum TypedRemoval {
    /// The word typed for the removal that is running now; nil everywhere else.
    @TaskLocal public static var word: String?

    /// Runs `removal` with `word` bound to the requests it makes.
    public static func confirmed<Result>(with word: String, _ removal: () throws -> Result) rethrows -> Result {
        try $word.withValue(word, operation: removal)
    }

    /// The same for a removal that is asynchronous. It runs where its caller does (a screen's
    /// model stays on the main actor).
    public static func confirmed<Result>(
        with word: String,
        isolation: isolated (any Actor)? = #isolation,
        _ removal: () async throws -> Result,
    ) async rethrows -> Result {
        try await $word.withValue(word, operation: removal, isolation: isolation)
    }
}

/// Sends the typed word with every change made while it is bound (``TypedRemoval``). A read never
/// carries it.
struct TypedRemovalMiddleware: ClientMiddleware {
    static let header: HTTPField.Name = {
        guard let name = HTTPField.Name("Listora-Confirm") else {
            preconditionFailure("Listora-Confirm is a valid header field name")
        }
        return name
    }()

    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID _: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?),
    ) async throws -> (HTTPResponse, HTTPBody?) {
        guard let word = TypedRemoval.word, request.method != .get else {
            return try await next(request, body, baseURL)
        }
        var request = request
        request.headerFields[Self.header] = word
        return try await next(request, body, baseURL)
    }
}

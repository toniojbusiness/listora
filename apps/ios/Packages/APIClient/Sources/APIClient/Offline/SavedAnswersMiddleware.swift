import Foundation
import HTTPTypes
import ListoraAPI
import OpenAPIRuntime

/// Keeps the server's answers to the reads that opted in (``OfflineRead``), and answers such a
/// read from the device when the server cannot be reached (docs/features/offline.md). A request
/// outside an opted-in read passes through untouched.
///
/// It is the outermost middleware: an answer from the device needs no token, and a token that
/// could not be renewed with no connection must not stand between the seller and their copy.
struct SavedAnswersMiddleware: ClientMiddleware {
    typealias Next = @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)

    /// The reads that are never kept and never answered from the device, whatever read asked
    /// for them, so that opting a screen in can never pick them up: a client's signed agreement
    /// and its pages, which stay on Listora (docs/features/clients.md), and the files the server
    /// hands out inside JSON (a backup, a spreadsheet). Named by the contract's operations, so
    /// renaming one there fails to compile here instead of quietly lifting the rule.
    static let neverKept: Set<String> = [
        Operations.GetClientAgreement.id,
        Operations.GetClientAgreementPage.id,
        Operations.GetSmallBackup.id,
        Operations.GetFullBackup.id,
        Operations.ExportSales.id,
        Operations.ExportInventory.id,
        Operations.ExportExpenses.id,
    ]

    let store: SavedAnswerStore
    let accessTokens: any AccessTokenProvider
    var patience: Duration = OfflineRead.patience

    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: Next,
    ) async throws -> (HTTPResponse, HTTPBody?) {
        guard let scope = OfflineRead.scope else {
            return try await next(request, body, baseURL)
        }
        // Whose copy this is. Only a read that may be kept has one, and only with somebody
        // signed in. Without one the server is asked as ever, and nothing answers for it.
        let isKept = request.method == .get && !Self.neverKept.contains(operationID)
        let account = isKept ? accessTokens.account : nil
        let key = Self.key(for: request, baseURL: baseURL)
        switch scope.mode {
        case .kept:
            return try kept(key, account: account, in: scope)
        case .live:
            guard let account else {
                return try await next(request, body, baseURL)
            }
            return try await live(key, account: account, in: scope) {
                try await next(request, body, baseURL)
            }
        }
    }

    /// The answer the device kept. Nothing is asked of the server in this run, least of all a
    /// change: what has no copy fails as it does with no connection.
    private func kept(
        _ key: String,
        account: String?,
        in scope: OfflineReadScope,
    ) throws -> (HTTPResponse, HTTPBody?) {
        guard let account, let answer = store.answer(for: key, account: account) else {
            throw URLError(.notConnectedToInternet)
        }
        scope.answered(savedAt: answer.savedAt)
        var response = HTTPResponse(status: .ok)
        response.headerFields[.contentType] = answer.contentType
        return (response, HTTPBody(answer.body))
    }

    /// The server's answer, held for the read to keep once all of it succeeded.
    private func live(
        _ key: String,
        account: String,
        in scope: OfflineReadScope,
        ask: @Sendable () async throws -> (HTTPResponse, HTTPBody?),
    ) async throws -> (HTTPResponse, HTTPBody?) {
        do {
            let hasCopy = store.hasAnswer(for: key, account: account)
            let (response, body) = try await answer(within: hasCopy ? patience : nil) {
                let (response, body) = try await ask()
                guard response.status == .ok, let body, Self.isKept(response) else {
                    return (response, .passed(body))
                }
                // Read to its end here, so a connection that drops midway counts as
                // unreachable and the copy stands in.
                return try await (response, .read(Data(collecting: body, upTo: .max)))
            }
            switch body {
            case let .read(data):
                let saved = SavedAnswer(
                    savedAt: store.now(),
                    contentType: response.headerFields[.contentType],
                    body: data,
                )
                scope.fetched(saved, for: key, account: account, store: store)
                return (response, HTTPBody(data))
            case let .passed(body):
                if response.status == .notFound || response.status == .gone {
                    // What the copy showed is no longer there.
                    store.remove(key, account: account)
                }
                return (response, body)
            }
        } catch {
            if Self.isUnreachable(error) {
                scope.unreachable()
            }
            throw error
        }
    }

    /// Only what a screen reads is kept: the server's JSON. A file it hands out (a photo, a
    /// backup, a spreadsheet) never is, whatever read asked for it.
    static func isKept(_ response: HTTPResponse) -> Bool {
        let type = response.headerFields[.contentType]?.lowercased() ?? ""
        return type.split(separator: ";").first?.trimmingCharacters(in: .whitespaces) == "application/json"
    }

    /// Whether `error` says the server could not be reached: no connection, a timeout, a
    /// connection that dropped. The transport's failure arrives wrapped by the runtime. A
    /// canceled request is not one: the screen that asked went away.
    static func isUnreachable(_ error: any Error) -> Bool {
        let underlying = (error as? ClientError)?.underlyingError ?? error
        guard let failure = underlying as? URLError else { return false }
        return failure.code != .cancelled
    }

    /// An answer's body: read whole to keep, or passed on as it came.
    private enum Body: Sendable {
        case read(Data)
        case passed(HTTPBody?)
    }

    /// The server's answer, or a timeout once `patience` is over. With no `patience` it waits as
    /// long as the request itself allows.
    private func answer(
        within patience: Duration?,
        _ ask: @Sendable () async throws -> (HTTPResponse, Body),
    ) async throws -> (HTTPResponse, Body) {
        guard let patience else {
            return try await ask()
        }
        // The group ends before this returns, so `ask` never outlives the call.
        return try await withoutActuallyEscaping(ask) { ask in
            try await withThrowingTaskGroup(of: (HTTPResponse, Body)?.self) { group in
                group.addTask { try await ask() }
                group.addTask {
                    try await Task.sleep(for: patience)
                    return nil
                }
                defer { group.cancelAll() }
                guard let first = try await group.next(), let answer = first else {
                    throw URLError(.timedOut)
                }
                return answer
            }
        }
    }

    /// What names a read: the server, and the path with its query. Two reads that differ in a
    /// filter, a page, a month, or a time zone are two copies.
    static func key(for request: HTTPRequest, baseURL: URL) -> String {
        "\(request.method.rawValue) \(baseURL.absoluteString) \(request.path ?? "")"
    }
}

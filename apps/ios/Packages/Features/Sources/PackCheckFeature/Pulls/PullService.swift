import APIClient
import Foundation
import ListoraAPI

typealias PullScan = Components.Schemas.PullScan
typealias PullList = Components.Schemas.PullList
typealias PullBin = Components.Schemas.PullBin
typealias PullEntry = Components.Schemas.PullItem

/// Pulling's calls (docs/features/pack-check.md, "Pulling"), returning the contract's types and
/// throwing ``APIFailure`` for every other answer. Every sentence and count comes from the
/// server; the day an item sold is named in this device's time zone, which each call sends. A
/// protocol so the models' tests run against a fake.
protocol PullService: Sendable {
    /// The sold items still on the shelf, by bin (`listPullItems`).
    func list() async throws(APIFailure) -> PullList
    /// A scan at the shelf (`pullItem`): what the code means, and the item marked pulled when it
    /// sold and waits to ship. The same key again is the same scan.
    func pull(code: String, idempotencyKey: String) async throws(APIFailure) -> PullScan
    /// What a scan would answer, without recording anything (`checkPull`).
    func check(code: String) async throws(APIFailure) -> PullScan
    /// "Put it back" (`putBackItem`): the item is to pull again.
    func putBack(saleID: String, itemID: String) async throws(APIFailure) -> PullScan
}

/// ``PullService`` over the generated client.
struct APIPullService: PullService {
    let client: Client
    /// The seller's time zone by name, as this device keeps it.
    var timeZone: @Sendable () -> String = { TimeZone.current.identifier }

    func list() async throws(APIFailure) -> PullList {
        switch try await call({ try await client.listPullItems(query: .init(timeZone: timeZone())) }) {
        case let .ok(response): try body { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func pull(code: String, idempotencyKey: String) async throws(APIFailure) -> PullScan {
        let output = try await call {
            try await client.pullItem(
                query: .init(timeZone: timeZone()),
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(code: code)),
            )
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func check(code: String) async throws(APIFailure) -> PullScan {
        switch try await call({ try await client.checkPull(query: .init(code: code, timeZone: timeZone())) }) {
        case let .ok(response): try body { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func putBack(saleID: String, itemID: String) async throws(APIFailure) -> PullScan {
        let output = try await call {
            try await client.putBackItem(
                path: .init(saleId: saleID, itemId: itemID),
                query: .init(timeZone: timeZone()),
            )
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func call<Output>(_ request: () async throws -> Output) async throws(APIFailure) -> Output {
        do {
            return try await request()
        } catch {
            throw APIFailure(error)
        }
    }

    private func body<Body>(_ read: () throws -> Body) throws(APIFailure) -> Body {
        do {
            return try read()
        } catch {
            throw APIFailure(error)
        }
    }
}

/// Pulling where no server is wired (previews, tests of other screens): nothing to pull.
struct UnavailablePulls: PullService {
    func list() async throws(APIFailure) -> PullList {
        throw .networkUnavailable
    }

    func pull(code _: String, idempotencyKey _: String) async throws(APIFailure) -> PullScan {
        throw .networkUnavailable
    }

    func check(code _: String) async throws(APIFailure) -> PullScan {
        throw .networkUnavailable
    }

    func putBack(saleID _: String, itemID _: String) async throws(APIFailure) -> PullScan {
        throw .networkUnavailable
    }
}

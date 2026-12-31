import APIClient
import Foundation
import ListoraAPI

typealias Today = Components.Schemas.Today
typealias TodayCard = Components.Schemas.TodayCard
typealias TodayMoneyPeriod = Components.Schemas.TodayMoneyPeriod
typealias Money = Components.Schemas.Money
typealias SummarySettings = Components.Schemas.TodaySummarySettings

/// The Today screen's calls, returning the contract's types and throwing ``APIFailure`` for every
/// other answer. A protocol so the models' tests run against a fake.
protocol TodayService: Sendable {
    /// What needs the seller now, computed by the server on every call (`getToday`). `timeZone`
    /// is this device's, which says what day it is for the seller: a pickup's days left count
    /// from it.
    func today(timeZone: String) async throws(APIFailure) -> Today
    /// One tap on a sold order: pack it, say it shipped, or take either back.
    func take(_ step: OrderStep, saleID: String, idempotencyKey: String) async throws(APIFailure)
    /// Asks the shop again to end a listing it could not end after a sale.
    func retry(operationID: String, idempotencyKey: String) async throws(APIFailure)
    func summarySettings() async throws(APIFailure) -> SummarySettings
    func saveSummarySettings(
        enabled: Bool,
        time: String,
        timeZone: String,
    ) async throws(APIFailure) -> SummarySettings
}

/// ``TodayService`` over the generated client.
struct APITodayService: TodayService {
    let client: Client
    let orders: OrderSteps

    /// `onQueued` runs at once the marketplace work a Retry queued for this device.
    init(client: Client, onQueued: @escaping @MainActor @Sendable () -> Void = {}) {
        self.client = client
        orders = OrderSteps(client: client, onQueued: onQueued)
    }

    func take(_ step: OrderStep, saleID: String, idempotencyKey: String) async throws(APIFailure) {
        _ = try await orders.take(step, saleID: saleID, idempotencyKey: idempotencyKey)
    }

    func retry(operationID: String, idempotencyKey: String) async throws(APIFailure) {
        try await orders.retry(operationID: operationID, idempotencyKey: idempotencyKey)
    }

    func today(timeZone: String) async throws(APIFailure) -> Today {
        switch try await call({ try await client.getToday(query: .init(timeZone: timeZone)) }) {
        case let .ok(response): try body { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func summarySettings() async throws(APIFailure) -> SummarySettings {
        switch try await call({ try await client.getTodaySettings() }) {
        case let .ok(response): try body { try response.body.json }
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func saveSummarySettings(
        enabled: Bool,
        time: String,
        timeZone: String,
    ) async throws(APIFailure) -> SummarySettings {
        let output = try await call {
            try await client.replaceTodaySettings(body: .json(.init(enabled: enabled, time: time, timeZone: timeZone)))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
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

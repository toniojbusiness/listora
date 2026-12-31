import Foundation
import ListoraAPI

/// One tap on a sold order (docs/features/today.md, "Sold items"): pack it, say it already
/// shipped, or take either back. Nothing is scanned or typed for any of them, and only Listora's
/// own record changes: no marketplace is told anything.
public enum OrderStep: String, CaseIterable, Hashable, Sendable {
    case pack
    case ship
    case undoPack
    case undoShip

    /// The button's words.
    public var title: String {
        switch self {
        case .pack: "Pack"
        case .ship: "Already Shipped"
        case .undoPack, .undoShip: "Undo"
        }
    }

    /// The button's full name to VoiceOver, on a screen with many orders.
    public func label(for name: String) -> String {
        switch self {
        case .pack, .ship: "\(title): \(name)"
        case .undoPack: "Undo packed: \(name)"
        case .undoShip: "Undo shipped: \(name)"
        }
    }

    /// What is said once it is done.
    public func said(of name: String) -> String {
        switch self {
        case .pack: "Packed: \(name)"
        case .ship: "Shipped: \(name)"
        case .undoPack: "Back in To Pack: \(name)"
        case .undoShip: "Not shipped after all: \(name)"
        }
    }

    /// The step that takes this one back, offered right after it; none for an undo.
    public var undo: OrderStep? {
        switch self {
        case .pack: .undoPack
        case .ship: .undoShip
        case .undoPack, .undoShip: nil
        }
    }

    public var isUndo: Bool {
        undo == nil
    }
}

extension Components.Schemas.SaleFulfillment {
    /// What the seller can do with the order now, the next step first.
    public var steps: [OrderStep] {
        OrderStep.allCases.filter { step in
            switch step {
            case .pack: canPack
            case .ship: canShip
            case .undoPack: canUndoPack
            case .undoShip: canUndoShip
            }
        }
    }
}

/// The calls behind the buttons of a sold order and of a marketplace issue.
public struct OrderSteps: Sendable {
    private let client: Client
    /// Runs at once the marketplace work a Retry queued for this device.
    private let onQueued: @MainActor @Sendable () -> Void

    public init(client: Client, onQueued: @escaping @MainActor @Sendable () -> Void = {}) {
        self.client = client
        self.onQueued = onQueued
    }

    /// Takes the step; the sale as it is after it. A resend with the same key is applied once.
    public func take(
        _ step: OrderStep,
        saleID: String,
        idempotencyKey key: String,
    ) async throws(APIFailure) -> Components.Schemas.Sale {
        switch step {
        case .pack: try await pack(saleID, key)
        case .ship: try await ship(saleID, key)
        case .undoPack: try await undoPack(saleID, key)
        case .undoShip: try await undoShip(saleID, key)
        }
    }

    /// Asks the shop again to end a listing it could not end after a sale.
    public func retry(operationID: String, idempotencyKey: String) async throws(APIFailure) {
        let output = try await call {
            try await client.retryOperation(
                path: .init(operationId: operationID),
                headers: .init(idempotencyKey: idempotencyKey),
            )
        }
        switch output {
        case .accepted: await onQueued()
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func pack(_ saleID: String, _ key: String) async throws(APIFailure) -> Components.Schemas.Sale {
        let output = try await call {
            try await client.markSalePacked(path: .init(saleId: saleID), headers: .init(idempotencyKey: key))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func ship(_ saleID: String, _ key: String) async throws(APIFailure) -> Components.Schemas.Sale {
        let output = try await call {
            try await client.markSaleShipped(
                path: .init(saleId: saleID),
                headers: .init(idempotencyKey: key),
                body: .json(.init()),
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

    private func undoPack(_ saleID: String, _ key: String) async throws(APIFailure) -> Components.Schemas.Sale {
        let output = try await call {
            try await client.undoSalePacked(path: .init(saleId: saleID), headers: .init(idempotencyKey: key))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func undoShip(_ saleID: String, _ key: String) async throws(APIFailure) -> Components.Schemas.Sale {
        let output = try await call {
            try await client.undoSaleShipped(path: .init(saleId: saleID), headers: .init(idempotencyKey: key))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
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

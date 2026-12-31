import APIClient
import Foundation
import ListoraAPI

/// The account's listing layout: how Listora's AI writes its listing copy
/// (docs/features/description-style.md). The seller's own layout is used on Depop, Poshmark, and
/// Vinted; Listora's default, when they never saved their own, is used on Depop and Poshmark.
public struct DescriptionStyle: Equatable, Sendable {
    /// The layout's instructions, written in Depop's terms; the name is the contract's.
    public let depop: String
    /// True when `depop` is Listora's default.
    public let depopIsDefault: Bool
    /// The layouts Listora offers as a starting point, its default first.
    public let layouts: [DescriptionStyleLayout]

    public init(depop: String, depopIsDefault: Bool, layouts: [DescriptionStyleLayout] = []) {
        self.depop = depop
        self.depopIsDefault = depopIsDefault
        self.layouts = layouts
    }
}

/// A listing layout that Listora offers: its name and summary for the seller, and the
/// instructions it stands for, which become the seller's own layout once saved.
public struct DescriptionStyleLayout: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let summary: String
    public let depop: String

    public init(id: String, name: String, summary: String, depop: String) {
        self.id = id
        self.name = name
        self.summary = summary
        self.depop = depop
    }
}

/// The listing layout's calls, a protocol so the model's tests run against a fake.
public protocol DescriptionStyleService: Sendable {
    func style() async throws(APIFailure) -> DescriptionStyle
    /// Saves `depop` as the account's own layout; Listora's default layout, word for word, goes
    /// back to the default.
    func save(depop: String) async throws(APIFailure) -> DescriptionStyle
}

/// ``DescriptionStyleService`` over the generated client (`getDescriptionStyle`,
/// `replaceDescriptionStyle`).
public struct APIDescriptionStyleService: DescriptionStyleService {
    let client: Client

    public init(client: Client) {
        self.client = client
    }

    public func style() async throws(APIFailure) -> DescriptionStyle {
        let output = try await call { try await client.getDescriptionStyle() }
        switch output {
        case let .ok(response):
            return try DescriptionStyle(decode { try response.body.json })
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func save(depop: String) async throws(APIFailure) -> DescriptionStyle {
        let output = try await call {
            try await client.replaceDescriptionStyle(body: .json(.init(depop: depop)))
        }
        switch output {
        case let .ok(response):
            return try DescriptionStyle(decode { try response.body.json })
        case let .forbidden(response):
            throw APIFailure(statusCode: 403, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func call<Output>(_ body: () async throws -> Output) async throws(APIFailure) -> Output {
        do {
            return try await body()
        } catch {
            throw APIFailure(error)
        }
    }

    private func decode<Value>(_ body: () throws -> Value) throws(APIFailure) -> Value {
        do {
            return try body()
        } catch {
            throw APIFailure(error)
        }
    }
}

extension DescriptionStyle {
    init(_ style: Components.Schemas.DescriptionStyle) {
        self.init(
            depop: style.depop,
            depopIsDefault: style.depopIsDefault,
            layouts: style.layouts.map {
                DescriptionStyleLayout(id: $0.id, name: $0.name, summary: $0.summary, depop: $0.depop)
            },
        )
    }
}

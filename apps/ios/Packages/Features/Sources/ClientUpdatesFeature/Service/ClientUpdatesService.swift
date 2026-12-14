import APIClient
import Foundation
import ListoraAPI

/// The client updates calls (docs/features/client-updates.md), a protocol so the models' tests
/// run against a fake. Every word, number, and due day is the server's; the app writes none.
/// Days are counted in `timeZone`, the seller's own.
public protocol ClientUpdatesService: Sendable {
    /// Every client with their update in one line, the ones due first.
    func updates(timeZone: String) async throws(APIFailure) -> ClientUpdatesList
    /// The update written for one client, as it is now.
    func update(clientID: String, timeZone: String) async throws(APIFailure) -> ClientUpdate
    /// Keeps how the client gets their update, and answers the update as it is now. A way the
    /// client's profile cannot reach is `validation_failed`.
    func setChannel(
        clientID: String,
        channel: UpdateChannel,
        timeZone: String,
    ) async throws(APIFailure) -> ClientUpdate
    /// Adds today to the client's sent log, and answers the update as it is now.
    func recordSent(
        clientID: String,
        via: SentVia,
        timeZone: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> ClientUpdate
    /// Takes a line off the client's sent log.
    func deleteSent(clientID: String, sentID: String) async throws(APIFailure)
}

/// ``ClientUpdatesService`` over the generated client.
public struct APIClientUpdatesService: ClientUpdatesService {
    let client: ListoraAPI.Client

    public init(client: ListoraAPI.Client) {
        self.client = client
    }

    public func updates(timeZone: String) async throws(APIFailure) -> ClientUpdatesList {
        switch try await call({ try await client.listClientUpdates(query: .init(timeZone: timeZone)) }) {
        case let .ok(response):
            return try ClientUpdatesList(decode { try response.body.json })
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func update(clientID: String, timeZone: String) async throws(APIFailure) -> ClientUpdate {
        let output = try await call {
            try await client.getClientUpdate(path: .init(clientId: clientID), query: .init(timeZone: timeZone))
        }
        switch output {
        case let .ok(response):
            return try ClientUpdate(decode { try response.body.json })
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func setChannel(
        clientID: String,
        channel: UpdateChannel,
        timeZone: String,
    ) async throws(APIFailure) -> ClientUpdate {
        let output = try await call {
            try await client.setClientUpdateChannel(
                path: .init(clientId: clientID),
                query: .init(timeZone: timeZone),
                body: .json(.init(channel: channel.known)),
            )
        }
        switch output {
        case let .ok(response):
            return try ClientUpdate(decode { try response.body.json })
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func recordSent(
        clientID: String,
        via: SentVia,
        timeZone: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> ClientUpdate {
        let output = try await call {
            try await client.recordClientUpdateSent(
                path: .init(clientId: clientID),
                query: .init(timeZone: timeZone),
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(via: via.known)),
            )
        }
        switch output {
        case let .created(response):
            return try ClientUpdate(decode { try response.body.json })
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func deleteSent(clientID: String, sentID: String) async throws(APIFailure) {
        let output = try await call {
            try await client.deleteClientUpdateSent(path: .init(clientId: clientID, sentId: sentID))
        }
        switch output {
        case .noContent:
            return
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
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

import APIClient
import Foundation
import ListoraAPI

/// The clients calls (docs/features/clients.md), a protocol so the models' tests run against a
/// fake. A client's signed agreement has its calls in ``ClientAgreementService``.
public protocol ClientsService: ClientAgreementService {
    /// Every client, by number, with how many items wait to be sorted and how many are the
    /// seller's own.
    func directory() async throws(APIFailure) -> ClientDirectory
    /// Adds a client, who takes the account's next number. Letters another client has are
    /// `already_exists`.
    func create(_ details: ClientDetails, idempotencyKey: String) async throws(APIFailure) -> Client
    /// Saves a client's details as a whole; the number stays.
    func replace(clientID: String, with details: ClientDetails) async throws(APIFailure) -> Client
    /// Sets the code a client's codes go on from, as the seller typed it; nil lets the next code
    /// follow the highest code on their items again. No item is given, loses, or changes a code.
    func setNextCode(clientID: String, to code: String?) async throws(APIFailure) -> Client
    /// Deletes a client with no items; one with items is `invalid_state_transition`.
    func delete(clientID: String) async throws(APIFailure)
    /// Letters to offer for a new client's name.
    func suggestedLetters(forName name: String) async throws(APIFailure) -> ClientLettersSuggestion
    /// A page of the filter's items, in the filter's order: every client's by client and code,
    /// one client's by code, the rest newest added first.
    func items(_ filter: ClientItemsFilter, cursor: String?) async throws(APIFailure) -> ClientItemPage
    /// Moves up to ``ClientsLimits/itemsPerMove`` items to a client or to the seller's own, and
    /// answers the items as they are now, in the order named. With `assignCodes`, each item
    /// without a code takes the client's next one, in that order.
    func move(
        itemIDs: [String],
        to destination: ItemDestination,
        assignCodes: Bool,
        idempotencyKey: String,
    ) async throws(APIFailure) -> [ClientItem]
    /// Gives a client's item its code and answers it: the code the seller typed (one another
    /// item has is `already_exists`), or with nil the client's next one.
    func setCode(itemID: String, code: String?) async throws(APIFailure) -> String
}

/// The contract's limits the app works within.
public enum ClientsLimits {
    /// Items one move may name.
    public static let itemsPerMove = 200
    /// Items a page of a list holds.
    public static let pageSize = 100
}

/// ``ClientsService`` over the generated client.
public struct APIClientsService: ClientsService {
    let client: ListoraAPI.Client

    public init(client: ListoraAPI.Client) {
        self.client = client
    }

    public func directory() async throws(APIFailure) -> ClientDirectory {
        switch try await call({ try await client.listClients() }) {
        case let .ok(response):
            return try ClientDirectory(decode { try response.body.json })
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func create(_ details: ClientDetails, idempotencyKey: String) async throws(APIFailure) -> Client {
        let output = try await call {
            try await client.createClient(
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(details.createBody),
            )
        }
        switch output {
        case let .created(response):
            return try Client(decode { try response.body.json })
        case let .conflict(response):
            throw APIFailure(statusCode: 409, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func replace(clientID: String, with details: ClientDetails) async throws(APIFailure) -> Client {
        let output = try await call {
            try await client.replaceClient(path: .init(clientId: clientID), body: .json(details.replaceBody))
        }
        switch output {
        case let .ok(response):
            return try Client(decode { try response.body.json })
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response):
            throw APIFailure(statusCode: 409, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func setNextCode(clientID: String, to code: String?) async throws(APIFailure) -> Client {
        let output = try await call {
            try await client.setClientNextCode(path: .init(clientId: clientID), body: .json(.init(code: code)))
        }
        switch output {
        case let .ok(response):
            return try Client(decode { try response.body.json })
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func delete(clientID: String) async throws(APIFailure) {
        switch try await call({ try await client.deleteClient(path: .init(clientId: clientID)) }) {
        case .noContent:
            return
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response):
            throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func suggestedLetters(forName name: String) async throws(APIFailure) -> ClientLettersSuggestion {
        let output = try await call {
            try await client.suggestClientCodeLetters(query: .init(name: name))
        }
        switch output {
        case let .ok(response):
            let suggestion = try decode { try response.body.json }
            return ClientLettersSuggestion(initials: suggestion.initials, letters: suggestion.letters)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func call<Output>(_ body: () async throws -> Output) async throws(APIFailure) -> Output {
        do {
            return try await body()
        } catch {
            throw APIFailure(error)
        }
    }

    func decode<Value>(_ body: () throws -> Value) throws(APIFailure) -> Value {
        do {
            return try body()
        } catch {
            throw APIFailure(error)
        }
    }
}

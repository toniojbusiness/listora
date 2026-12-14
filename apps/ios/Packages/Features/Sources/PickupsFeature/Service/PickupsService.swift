import APIClient
import Core
import Foundation
import ListoraAPI

typealias PickupClock = Components.Schemas.PickupClock
typealias ClockPickup = Components.Schemas.PickupClockPickup
typealias ClockItem = Components.Schemas.PickupClockItem
typealias PickupDetail = Components.Schemas.PickupClockPickupDetail
typealias ItemReturnResult = Components.Schemas.ItemReturnResult
typealias ItemReturnListing = Components.Schemas.ItemReturnListing

/// The pickups' calls (docs/features/pickups.md), returning the contract's types and throwing
/// ``APIFailure`` for every other answer. A protocol so the models' tests run against a fake.
protocol PickupsService: Sendable {
    /// Every pickup's clock and the items that need the seller, of one client or of all, read
    /// on the seller's today in `timeZone` (`getPickupClock`).
    func clock(clientID: String?, timeZone: String) async throws(APIFailure) -> PickupClock
    /// One pickup's clock and its items (`getPickupClockPickup`).
    func pickup(id: String, timeZone: String) async throws(APIFailure) -> PickupDetail
    /// The account's clients, to choose whose a new pickup is (`listClients`).
    func clients() async throws(APIFailure) -> [ClientReference]
    /// Records a pickup made on `day`, `YYYY-MM-DD` (`createClientPickup`).
    func createPickup(clientID: String, day: String, idempotencyKey: String) async throws(APIFailure)
    func changeDay(ofPickup pickupID: String, clientID: String, to day: String) async throws(APIFailure)
    /// Only a pickup with no items can be deleted (`deleteClientPickup`).
    func deletePickup(id: String, clientID: String) async throws(APIFailure)
    /// Marks the item as given back today and takes its listings down (`returnItem`).
    func returnItem(id: String, timeZone: String, idempotencyKey: String) async throws(APIFailure)
        -> ItemReturnResult
    func undoReturn(itemID: String) async throws(APIFailure)
}

/// ``PickupsService`` over the generated client.
struct APIPickupsService: PickupsService {
    let client: Client

    func clock(clientID: String?, timeZone: String) async throws(APIFailure) -> PickupClock {
        let output = try await call {
            try await client.getPickupClock(query: .init(timeZone: timeZone, clientId: clientID))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func pickup(id: String, timeZone: String) async throws(APIFailure) -> PickupDetail {
        let output = try await call {
            try await client.getPickupClockPickup(path: .init(pickupId: id), query: .init(timeZone: timeZone))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func clients() async throws(APIFailure) -> [ClientReference] {
        switch try await call({ try await client.listClients() }) {
        case let .ok(response): try body { try response.body.json }.data.map { ClientReference($0) }
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func createPickup(clientID: String, day: String, idempotencyKey: String) async throws(APIFailure) {
        let output = try await call {
            try await client.createClientPickup(
                path: .init(clientId: clientID),
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(pickedUpOn: day)),
            )
        }
        switch output {
        case .created: return
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func changeDay(ofPickup pickupID: String, clientID: String, to day: String) async throws(APIFailure) {
        let output = try await call {
            try await client.replaceClientPickup(
                path: .init(clientId: clientID, pickupId: pickupID),
                body: .json(.init(pickedUpOn: day)),
            )
        }
        switch output {
        case .ok: return
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func deletePickup(id: String, clientID: String) async throws(APIFailure) {
        let output = try await call {
            try await client.deleteClientPickup(path: .init(clientId: clientID, pickupId: id))
        }
        switch output {
        case .noContent: return
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func returnItem(id: String, timeZone: String, idempotencyKey: String) async throws(APIFailure)
        -> ItemReturnResult
    {
        let output = try await call {
            try await client.returnItem(
                path: .init(itemId: id),
                query: .init(timeZone: timeZone),
                headers: .init(idempotencyKey: idempotencyKey),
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

    func undoReturn(itemID: String) async throws(APIFailure) {
        switch try await call({ try await client.undoItemReturn(path: .init(itemId: itemID)) }) {
        case .noContent: return
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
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

extension ClientReference {
    /// The client as the server's client names them.
    init(_ client: Components.Schemas.Client) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.value1?.rawValue ?? client.color.value2,
        )
    }

    /// The client as an item or a pickup names them.
    init(_ client: Components.Schemas.ItemClient) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.value1?.rawValue ?? client.color.value2,
        )
    }
}

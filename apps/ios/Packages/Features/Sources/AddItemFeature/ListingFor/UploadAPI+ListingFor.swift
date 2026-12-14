import APIClient
import Foundation
import ListoraAPI

/// What creating a draft's server item came to.
enum ItemCreation: Equatable, Sendable {
    case created(CreatedItem)
    /// The server refused the item for its owner, and created nothing: the client, or the pickup,
    /// is not one of this account's any more.
    case ownerRefused(OwnerRefusal)
}

/// Which part of an item's owner the server no longer has.
enum OwnerRefusal: Equatable, Sendable {
    case client
    case pickup

    /// What the draft says until the seller chooses again.
    var message: String {
        switch self {
        case .client: "This client is no longer in Listora. Choose who this item is for."
        case .pickup: "This pickup is no longer in Listora. Choose who this item is for."
        }
    }
}

/// Reads the clients "Listing for" is chosen from; a protocol so its model's tests run on a fake.
protocol ListingClientsSource: Sendable {
    /// The account's clients, by number.
    func clients() async throws(APIFailure) -> [ListingClient]
    /// A client's pickups, the newest day first; nil when the client no longer exists.
    func pickups(clientID: String) async throws(APIFailure) -> [ListingPickup]?
    /// Records a pickup of a client made on `day`, `yyyy-MM-dd`: "New pickup", where the bag is
    /// being listed. Asking again with the same key makes no second pickup. Nil when the client
    /// no longer exists.
    func startPickup(clientID: String, day: String, idempotencyKey: String) async throws(APIFailure) -> ListingPickup?
}

extension ListingOwner {
    /// The owner as the contract names it (`ItemOwnerChoice`).
    var contract: Components.Schemas.ItemOwnerChoice {
        guard let client else { return .init(ownership: .own) }
        return .init(ownership: .client, clientId: client.id, pickupId: pickup?.id)
    }
}

extension ServerOwner {
    init(
        ownership: Components.Schemas.ItemOwnership?,
        client: Components.Schemas.ItemClient?,
        pickup: Components.Schemas.ItemPickup?,
    ) {
        self.init(
            ownership: ownership?.value1?.rawValue ?? ownership?.value2,
            clientID: client?.id,
            pickupID: pickup?.id,
        )
    }
}

extension CreatedItem {
    init(_ item: Components.Schemas.Item) {
        self.init(
            id: item.id,
            sku: item.sku,
            clientCode: item.clientCode,
            owner: ServerOwner(ownership: item.ownership, client: item.client, pickup: item.pickup),
        )
    }

    init(_ item: Components.Schemas.ItemSummary) {
        self.init(
            id: item.id,
            sku: item.sku,
            clientCode: item.clientCode,
            owner: ServerOwner(ownership: item.ownership, client: item.client, pickup: item.pickup),
        )
    }
}

extension ListingClient {
    init(_ client: Components.Schemas.Client) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.value1?.rawValue ?? client.color.value2,
        )
    }
}

/// The "Listing for" calls: the clients and pickups the choice is made from, and moving an item
/// the server made without its owner.
extension UploadAPI: ListingClientsSource {
    /// A `422` that names the owner is the server refusing the client or the pickup; any other is
    /// thrown as it is.
    static func refusal(of response: Components.Responses.ValidationFailed) throws(APIFailure) -> ItemCreation {
        let fields = (response.errorResponse.error.fieldErrors ?? []).map(\.field)
        guard fields.contains(where: { $0.hasPrefix("owner") }) else {
            throw APIFailure(statusCode: 422, response: response)
        }
        return .ownerRefused(fields.contains("owner.clientId") ? .client : .pickup)
    }

    func clients() async throws(APIFailure) -> [ListingClient] {
        let output = try await call { try await client.listClients() }
        switch output {
        case let .ok(response):
            return try body { try response.body.json }.data.map(ListingClient.init)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func pickups(clientID: String) async throws(APIFailure) -> [ListingPickup]? {
        let output = try await call { try await client.listClientPickups(path: .init(clientId: clientID)) }
        switch output {
        case let .ok(response):
            return try body { try response.body.json }.data.map {
                ListingPickup(id: $0.id, pickedUpOn: $0.pickedUpOn)
            }
        case .notFound:
            return nil
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func startPickup(clientID: String, day: String, idempotencyKey: String) async throws(APIFailure) -> ListingPickup? {
        let output = try await call {
            try await client.createClientPickup(
                path: .init(clientId: clientID),
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(pickedUpOn: day)),
            )
        }
        switch output {
        case let .created(response):
            let pickup = try body { try response.body.json }
            return ListingPickup(id: pickup.id, pickedUpOn: pickup.pickedUpOn)
        case .notFound:
            return nil
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    /// Makes an existing item `owner`'s (`setItemsOwner`): one the server created without its
    /// owner, such as a kept scan's. A client's item without a code takes the client's next one.
    /// Asking again changes nothing, so each call is a request of its own.
    func setOwner(itemID: String, owner: ListingOwner) async throws(APIFailure) -> CreatedItem {
        let output = try await call {
            try await client.setItemsOwner(
                headers: .init(idempotencyKey: UUID().uuidString.lowercased()),
                body: .json(.init(itemIds: [itemID], owner: owner.contract, assignCodes: owner.isOwn ? nil : true)),
            )
        }
        switch output {
        case let .ok(response):
            guard let item = try body({ try response.body.json }).data.first(where: { $0.id == itemID }) else {
                throw APIFailure(
                    statusCode: 200,
                    code: "invalid_response",
                    message: "Listora sent an answer this version of the app cannot read.",
                    retryable: true,
                )
            }
            return CreatedItem(item)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }
}

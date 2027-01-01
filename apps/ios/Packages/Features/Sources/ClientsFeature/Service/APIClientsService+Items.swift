import APIClient
import Core
import Foundation
import ListoraAPI

/// The item calls of ``APIClientsService``: a scope's items, moving items to a client or to the
/// seller's own, and an item's code.
extension APIClientsService {
    public func items(_ filter: ClientItemsFilter, cursor: String?) async throws(APIFailure) -> ClientItemPage {
        let output = try await call {
            try await client.listItems(query: .init(
                ownership: filter.ownership,
                clientId: filter.clientID,
                sort: filter.sort,
                cursor: cursor,
                limit: Int32(ClientsLimits.pageSize),
            ))
        }
        switch output {
        case let .ok(response):
            let page = try decode { try response.body.json }
            return ClientItemPage(items: page.data.map(ClientItem.init), nextCursor: page.nextCursor)
        case let .badRequest(response):
            throw APIFailure(statusCode: 400, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func move(
        itemIDs: [String],
        to destination: ItemDestination,
        assignCodes: Bool,
        idempotencyKey: String,
    ) async throws(APIFailure) -> [ClientItem] {
        let body = Components.Schemas.ItemsOwnerSet(
            itemIds: itemIDs,
            owner: destination.ownerChoice,
            // Only a client's items take codes; the server refuses the flag with the seller's own.
            assignCodes: destination.clientID != nil && assignCodes ? true : nil,
        )
        let output = try await call {
            try await client.setItemsOwner(headers: .init(idempotencyKey: idempotencyKey), body: .json(body))
        }
        switch output {
        case let .ok(response):
            return try decode { try response.body.json }.data.map(ClientItem.init)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func setCode(itemID: String, code: String?) async throws(APIFailure) -> String {
        let output = try await call {
            try await client.setItemClientCode(path: .init(itemId: itemID), body: .json(.init(code: code)))
        }
        switch output {
        case let .ok(response):
            guard let saved = try decode({ try response.body.json }).clientCode else {
                throw APIFailure(
                    statusCode: 200,
                    code: "invalid_response",
                    message: "Listora sent an answer this version of the app cannot read.",
                    retryable: true,
                )
            }
            return saved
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
}

extension ClientItemsFilter {
    var ownership: Components.Schemas.KnownItemOwnership {
        switch self {
        case .clients, .client: .client
        case .own: .own
        case .unsorted: .unsorted
        }
    }

    var clientID: String? {
        if case let .client(id) = self {
            id
        } else {
            nil
        }
    }

    /// The order the server sends the list in: every client's items by the client's number and
    /// then by code, one client's by code (`JR999` before `JR1000`, the ones without a code
    /// last), the rest newest added first (the server's own order, so none is named).
    var sort: Components.Schemas.ItemSort? {
        switch self {
        case .clients: .client
        case .client: .clientCode
        case .own, .unsorted: nil
        }
    }
}

extension ItemDestination {
    var clientID: String? {
        if case let .client(id) = self {
            id
        } else {
            nil
        }
    }

    var ownerChoice: Components.Schemas.ItemOwnerChoice {
        switch self {
        case let .client(id): .init(ownership: .client, clientId: id)
        case .own: .init(ownership: .own)
        }
    }
}

extension ClientItem {
    /// The item of an inventory list. An ownership this build does not know waits with the
    /// unsorted ones, as the contract asks.
    init(_ item: Components.Schemas.ItemSummary) {
        let photo = item.coverPhoto
        let ownership = item.ownership?.value1.flatMap { ItemOwnership(rawValue: $0.rawValue) } ?? .unsorted
        self.init(
            id: item.id,
            title: item.title,
            status: item.status.value1?.rawValue ?? item.status.value2 ?? "",
            priceCents: item.listPrice?.amountCents,
            currency: item.listPrice?.currency.rawValue ?? "USD",
            thumbnailURL: (photo?.urls?.thumbnail).flatMap(URL.init(string:)),
            photoURL: (photo?.urls?.listing).flatMap(URL.init(string:)),
            photoAspectRatio: photo
                .flatMap { $0.height > 0 && $0.width > 0 ? CGFloat($0.width) / CGFloat($0.height) : nil },
            ownership: ownership,
            client: ownership == .client ? item.client.map(ClientReference.init) : nil,
            code: item.clientCode,
            returnedOn: item.returnedOn,
            sale: item.sale.map {
                .init(
                    priceCents: $0.salePrice.amountCents,
                    currency: $0.salePrice.currency.rawValue,
                    soldAt: $0.soldAt,
                )
            },
        )
    }
}

extension ClientReference {
    init(_ client: Components.Schemas.ItemClient) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.name,
        )
    }
}

extension Components.Schemas.ClientColor {
    /// The shade's name, known to this build or not.
    var name: String? {
        value1?.rawValue ?? value2
    }
}

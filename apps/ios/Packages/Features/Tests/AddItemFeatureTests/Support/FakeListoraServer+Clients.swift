import Foundation

/// Clients, pickups, and whose an item is in the fake, true to the contract where "Listing for"
/// depends on it (docs/features/clients.md): a new client item takes the client's next code in
/// the order items are created, a client or pickup the account does not have is a `422` naming
/// the owner's field, and moving an item gives it its owner and, for a client, a code.
extension FakeListoraServer {
    struct Pickup: Equatable {
        var id: String
        var pickedUpOn: String
    }

    struct Client: Equatable {
        var id: String
        var number: Int
        var name: String
        var codeLetters: String
        var color: String
        /// The number the client's next code takes.
        var nextCode = 1
        /// The newest day first.
        var pickups: [Pickup] = []
    }

    /// Whose an item is: the seller's own, or a client's with the code it took.
    struct Owner: Equatable {
        var client: Client?
        var pickup: Pickup?
        var code: String?
    }

    /// What a request's `owner` came to: the owner (none: unsorted), or the `422` that refuses it.
    enum OwnerAnswer {
        case owner(Owner?)
        case refused(StubReply)
    }

    // MARK: What a test sets up

    /// Adds a client with the account's next number. Invented people only.
    @discardableResult
    func addClient(name: String, letters: String, color: String = "magenta") -> Client {
        state.withLock { state in
            let client = Client(
                id: UUID().uuidString.lowercased(),
                number: state.nextClientNumber,
                name: name,
                codeLetters: letters,
                color: color,
            )
            state.nextClientNumber += 1
            state.clients.append(client)
            return client
        }
    }

    /// Adds a pickup of a client, keeping the newest day first.
    @discardableResult
    func addPickup(clientID: String, on day: String) -> Pickup {
        state.withLock { state in
            let pickup = Pickup(id: UUID().uuidString.lowercased(), pickedUpOn: day)
            if let index = state.clients.firstIndex(where: { $0.id == clientID }) {
                state.clients[index].pickups.append(pickup)
                state.clients[index].pickups.sort { $0.pickedUpOn > $1.pickedUpOn }
            }
            return pickup
        }
    }

    func removeClient(_ id: String) {
        state.withLock { $0.clients.removeAll { $0.id == id } }
    }

    func removePickup(_ id: String) {
        state.withLock { state in
            for index in state.clients.indices {
                state.clients[index].pickups.removeAll { $0.id == id }
            }
        }
    }

    // MARK: Routes

    /// `createItem`: the item is its owner's, and unsorted without one.
    /// `createItem`. With a `creationKey` an item was already created with, the answer is that
    /// item and nothing is created: no second item, no second code (`ItemCreate.creationKey`).
    static func createItem(_ request: StubRequest, in state: inout State) -> StubReply {
        let body = json(request.body)
        let creationKey = body?["creationKey"] as? String
        if let creationKey, let made = state.creationKeys[creationKey].flatMap({ state.items[$0] }) {
            return .json(201, itemJSON(made))
        }
        switch owner(in: body, state: &state) {
        case let .owner(owner):
            let item = newItem(in: &state, owner: owner)
            if let creationKey {
                state.creationKeys[creationKey] = item.id
            }
            return .json(201, itemJSON(item))
        case let .refused(refusal):
            return refusal
        }
    }

    static func clientRoute(_ request: StubRequest, parts: [String], in state: inout State) -> StubReply {
        switch (request.method, parts.count) {
        case ("GET", 2) where parts[1] == "clients":
            let list: [String: Any] = [
                "data": state.clients.map { clientJSON($0, state: state) },
                "unsortedItemCount": state.items.values.count { $0.ownership == "unsorted" },
                "ownItemCount": state.items.values.count { $0.ownership == "own" },
            ]
            return .json(200, list)
        case ("GET", 4) where parts[1] == "clients" && parts[3] == "pickups":
            guard let client = state.clients.first(where: { $0.id == parts[2] }) else { return notFound }
            return .json(200, ["data": client.pickups.map { pickupJSON($0, client: client, state: state) }])
        case ("POST", 4) where parts[1] == "clients" && parts[3] == "pickups":
            guard let index = state.clients.firstIndex(where: { $0.id == parts[2] }) else { return notFound }
            guard let day = json(request.body)?["pickedUpOn"] as? String else {
                return refusal(field: "pickedUpOn", message: "is required")
            }
            let pickup = Pickup(id: UUID().uuidString.lowercased(), pickedUpOn: day)
            state.clients[index].pickups.append(pickup)
            state.clients[index].pickups.sort { $0.pickedUpOn > $1.pickedUpOn }
            return .json(201, pickupJSON(pickup, client: state.clients[index], state: state))
        case ("POST", 2) where parts[1] == "item-owners":
            return setOwners(request, in: &state)
        default:
            return notFound
        }
    }

    /// The owner a request's `owner` names, with a client's next code taken, or the `422` for a
    /// client or pickup the account does not have.
    static func owner(in body: [String: Any]?, state: inout State) -> OwnerAnswer {
        guard let choice = body?["owner"] as? [String: Any] else { return .owner(nil) }
        guard choice["ownership"] as? String == "client" else { return .owner(Owner()) }
        guard let clientID = choice["clientId"] as? String,
              let index = state.clients.firstIndex(where: { $0.id == clientID })
        else {
            return .refused(refusal(field: "owner.clientId", message: "is not a client in this account"))
        }
        var pickup: Pickup?
        if let pickupID = choice["pickupId"] as? String {
            pickup = state.clients[index].pickups.first { $0.id == pickupID }
            guard pickup != nil else {
                return .refused(refusal(field: "owner.pickupId", message: "is not a pickup of this client"))
            }
        }
        let code = nextCode(ofClientAt: index, in: &state)
        return .owner(Owner(client: state.clients[index], pickup: pickup, code: code))
    }

    private static func nextCode(ofClientAt index: Int, in state: inout State) -> String {
        let code = String(format: "%@%03d", state.clients[index].codeLetters, state.clients[index].nextCode)
        state.clients[index].nextCode += 1
        return code
    }

    private static func refusal(field: String, message: String) -> StubReply {
        let error: [String: Any] = [
            "code": "validation_failed", "message": "Some of this isn't right.", "retryable": false,
            "requestId": "req-test", "fieldErrors": [["field": field, "message": message]],
        ]
        return .json(422, ["error": error])
    }

    /// `setItemsOwner`: each item becomes the owner's; a client's item without a code of that
    /// client takes the client's next one when `assignCodes` is set.
    private static func setOwners(_ request: StubRequest, in state: inout State) -> StubReply {
        let body = json(request.body)
        guard let ids = body?["itemIds"] as? [String], ids.allSatisfy({ state.items[$0] != nil }) else {
            return refusal(field: "itemIds", message: "is not an item of this account")
        }
        let choice = body?["owner"] as? [String: Any]
        let clientIndex = (choice?["clientId"] as? String).flatMap { id in state.clients.firstIndex { $0.id == id } }
        if choice?["ownership"] as? String == "client", clientIndex == nil {
            return refusal(field: "owner.clientId", message: "is not a client in this account")
        }
        for id in ids {
            guard var item = state.items[id] else { continue }
            if let clientIndex {
                let client = state.clients[clientIndex]
                let stays = item.owner?.client?.id == client.id
                var owner = Owner(client: client, pickup: item.owner?.pickup, code: stays ? item.owner?.code : nil)
                if let pickupID = choice?["pickupId"] as? String {
                    owner.pickup = client.pickups.first { $0.id == pickupID }
                } else if !stays {
                    owner.pickup = nil
                }
                if owner.code == nil, body?["assignCodes"] as? Bool == true {
                    owner.code = nextCode(ofClientAt: clientIndex, in: &state)
                }
                item.owner = owner
            } else {
                item.owner = Owner()
            }
            state.items[id] = item
        }
        return .json(200, ["data": ids.compactMap { state.items[$0] }.map(summaryJSON)])
    }

    // MARK: JSON

    /// Whose an item is, as `Item` and `ItemSummary` carry it.
    static func ownerJSON(_ item: Item) -> [String: Any] {
        guard let owner = item.owner else { return ["ownership": "unsorted"] }
        guard let client = owner.client else { return ["ownership": "own"] }
        var json: [String: Any] = [
            "ownership": "client",
            "client": [
                "id": client.id, "number": client.number, "name": client.name,
                "codeLetters": client.codeLetters, "color": client.color,
            ],
        ]
        json["clientCode"] = owner.code
        if let pickup = owner.pickup {
            json["pickup"] = ["id": pickup.id, "pickedUpOn": pickup.pickedUpOn]
        }
        return json
    }

    static func summaryJSON(_ item: Item) -> [String: Any] {
        let summary: [String: Any] = [
            "id": item.id, "sku": item.sku, "status": "draft", "listings": [Any](),
            "createdAt": timestamp, "updatedAt": timestamp,
        ]
        return summary.merging(ownerJSON(item)) { _, owner in owner }
    }

    private static func clientJSON(_ client: Client, state: State) -> [String: Any] {
        [
            "id": client.id, "number": client.number, "name": client.name, "codeLetters": client.codeLetters,
            "color": client.color, "updateCadence": "weekly",
            "itemCount": state.items.values.count { $0.owner?.client?.id == client.id },
            "nextCode": String(format: "%@%03d", client.codeLetters, client.nextCode),
            "createdAt": timestamp, "updatedAt": timestamp,
        ]
    }

    private static func pickupJSON(_ pickup: Pickup, client: Client, state: State) -> [String: Any] {
        [
            "id": pickup.id, "clientId": client.id, "pickedUpOn": pickup.pickedUpOn,
            "itemCount": state.items.values.count { $0.owner?.pickup?.id == pickup.id },
            "createdAt": timestamp, "updatedAt": timestamp,
        ]
    }
}

extension FakeListoraServer.Item {
    /// `own`, `client`, or `unsorted` for an item created without an owner.
    var ownership: String {
        guard let owner else { return "unsorted" }
        return owner.client == nil ? "own" : "client"
    }
}

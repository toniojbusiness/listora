import APIClient
import Core
import Foundation
import ListoraAPI
@testable import PickupsFeature

/// Decodes a contract type from the JSON object the server would send.
func decode<T: Decodable>(_: T.Type, _ object: [String: Any]) throws -> T {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    return try decoder.decode(T.self, from: JSONSerialization.data(withJSONObject: object))
}

/// Jane Roe, Client 1, as an item or a pickup names her.
var jane: [String: Any] {
    ["id": "client-1", "number": 1, "name": "Jane Roe", "codeLetters": "JR", "color": "coral"]
}

/// A pickup made on 2026-12-01 as the server sends it on its day 90; `overrides` replace its
/// properties and `tally` its items.
func pickupObject(
    id: String = "pickup-1",
    overrides: [String: Any] = [:],
    tally: [String: Int] = ["items": 3, "toList": 1, "listed": 1, "sold": 1, "out": 2],
) -> [String: Any] {
    let counts = ["items": 0, "toList": 0, "listed": 0, "archived": 0, "sold": 0, "returned": 0, "out": 0]
    let object: [String: Any] = [
        "id": id,
        "client": jane,
        "pickedUpOn": "2026-12-01",
        "finishListingBy": "2026-12-15",
        "headsUpOn": "2027-02-14",
        "goesBackOn": "2027-03-01",
        "day": 90,
        "daysLeft": 0,
        "daysOver": 0,
        "daysLeftLabel": "Goes back today",
        "stage": "give_back",
        "open": true,
        "listingOverdue": true,
        "tally": counts.merging(tally) { $1 },
    ]
    return object.merging(overrides) { $1 }
}

/// An item of that pickup as the server sends it: listed, and due back today.
func itemObject(
    id: String = "item-1",
    code: String? = "JR001",
    title: String? = "Wool coat",
    overrides: [String: Any] = [:],
) -> [String: Any] {
    var object: [String: Any] = [
        "id": id,
        "sku": "AJ-000001",
        "listPrice": ["amountCents": 2800, "currency": "USD"],
        "status": "listed",
        "state": "listed",
        "stage": "give_back",
        "client": jane,
        "pickup": ["id": "pickup-1", "pickedUpOn": "2026-12-01"],
        "goesBackOn": "2027-03-01",
        "daysLeft": 0,
        "daysOver": 0,
        "daysLeftLabel": "Goes back today",
        "liveOn": ["poshmark"],
    ]
    if let code {
        object["clientCode"] = code
    }
    if let title {
        object["title"] = title
    }
    return object.merging(overrides) { $1 }
}

func clock(
    pickups: [[String: Any]] = [],
    headsUp: [[String: Any]] = [],
    giveBack: [[String: Any]] = [],
    stillListed: [[String: Any]] = [],
) throws -> PickupClock {
    try decode(PickupClock.self, [
        "today": "2027-03-01",
        "pickups": pickups,
        "headsUp": headsUp,
        "giveBack": giveBack,
        "stillListed": stillListed,
    ])
}

/// What giving an item back answered: one entry per live listing.
func returnResult(listings: [[String: Any]] = []) throws -> ItemReturnResult {
    try decode(ItemReturnResult.self, ["itemId": "item-1", "returnedOn": "2027-03-01", "listings": listings])
}

func returnListing(outcome: String, message: String, marketplace: String = "poshmark") -> [String: Any] {
    [
        "listingId": "listing-1",
        "marketplace": marketplace,
        "outcome": outcome,
        "statusDisplay": ["tone": "in_progress", "label": "Ending..."],
        "message": message,
    ]
}

/// A call a test's model made.
enum PickupCall: Equatable {
    case clock(clientID: String?, timeZone: String)
    case pickup(id: String, timeZone: String)
    case clients
    case createPickup(clientID: String, day: String, key: String)
    case changeDay(pickupID: String, clientID: String, day: String)
    case deletePickup(id: String, clientID: String)
    case returnItem(id: String, timeZone: String, key: String)
    case undoReturn(itemID: String)
}

/// A scripted ``PickupsService`` that records what it was asked. Each list answers its calls in
/// order; one that ran out answers as if offline, except where a default is named.
final class FakePickupsService: PickupsService, @unchecked Sendable {
    private let lock = NSLock()
    private var clocks: [Result<PickupClock, APIFailure>]
    private var details: [Result<PickupDetail, APIFailure>]
    private var returns: [Result<ItemReturnResult, APIFailure>]
    private var writes: [Result<Void, APIFailure>]
    private let clientList: [ClientReference]
    private var recorded: [PickupCall] = []

    /// `writes` answers the calls that return nothing (a new pickup, a changed day, a delete, an
    /// undo), which succeed once it ran out.
    init(
        clocks: [Result<PickupClock, APIFailure>] = [],
        details: [Result<PickupDetail, APIFailure>] = [],
        returns: [Result<ItemReturnResult, APIFailure>] = [],
        writes: [Result<Void, APIFailure>] = [],
        clients: [ClientReference] = [],
    ) {
        self.clocks = clocks
        self.details = details
        self.returns = returns
        self.writes = writes
        clientList = clients
    }

    var calls: [PickupCall] {
        lock.withLock { recorded }
    }

    func clock(clientID: String?, timeZone: String) async throws(APIFailure) -> PickupClock {
        let answer: Result<PickupClock, APIFailure> = lock.withLock {
            recorded.append(.clock(clientID: clientID, timeZone: timeZone))
            return clocks.isEmpty ? .failure(.networkUnavailable) : clocks.removeFirst()
        }
        return try answer.get()
    }

    func pickup(id: String, timeZone: String) async throws(APIFailure) -> PickupDetail {
        let answer: Result<PickupDetail, APIFailure> = lock.withLock {
            recorded.append(.pickup(id: id, timeZone: timeZone))
            return details.isEmpty ? .failure(.networkUnavailable) : details.removeFirst()
        }
        return try answer.get()
    }

    func clients() async throws(APIFailure) -> [ClientReference] {
        lock.withLock {
            recorded.append(.clients)
            return clientList
        }
    }

    func createPickup(clientID: String, day: String, idempotencyKey: String) async throws(APIFailure) {
        try write(.createPickup(clientID: clientID, day: day, key: idempotencyKey))
    }

    func changeDay(ofPickup pickupID: String, clientID: String, to day: String) async throws(APIFailure) {
        try write(.changeDay(pickupID: pickupID, clientID: clientID, day: day))
    }

    func deletePickup(id: String, clientID: String) async throws(APIFailure) {
        try write(.deletePickup(id: id, clientID: clientID))
    }

    func returnItem(id: String, timeZone: String, idempotencyKey: String) async throws(APIFailure)
        -> ItemReturnResult
    {
        let answer: Result<ItemReturnResult, APIFailure> = lock.withLock {
            recorded.append(.returnItem(id: id, timeZone: timeZone, key: idempotencyKey))
            return returns.isEmpty ? .failure(.networkUnavailable) : returns.removeFirst()
        }
        return try answer.get()
    }

    func undoReturn(itemID: String) async throws(APIFailure) {
        try write(.undoReturn(itemID: itemID))
    }

    private func write(_ call: PickupCall) throws(APIFailure) {
        let answer: Result<Void, APIFailure> = lock.withLock {
            recorded.append(call)
            return writes.isEmpty ? .success(()) : writes.removeFirst()
        }
        try answer.get()
    }
}

/// The server's refusal of a request, as the app reads it.
func refusal(_ status: Int, _ message: String) -> APIFailure {
    APIFailure(statusCode: status, code: "invalid_state_transition", message: message, retryable: false)
}

/// Noon UTC on 2027-03-01, the day the fixtures were read on.
let fixtureNow = Date(timeIntervalSince1970: 1_803_902_400)
let newYork = TimeZone(identifier: "America/New_York") ?? .gmt
let english = Locale(identifier: "en_US")

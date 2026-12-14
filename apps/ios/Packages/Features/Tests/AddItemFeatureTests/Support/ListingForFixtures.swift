import APIClient
import Core
import Foundation
import Synchronization
@testable import AddItemFeature

// Invented clients and pickups; no real person's details.

extension ListingClient {
    static let jane = ListingClient(
        id: "client-jr",
        number: 1,
        name: "Jane Roe",
        codeLetters: "JR",
        colorName: "magenta",
    )
    static let sam = ListingClient(id: "client-sp", number: 2, name: "Sam Poe", codeLetters: "SP", colorName: "teal")

    /// A client of the fake server, as "Listing for" keeps them.
    init(_ client: FakeListoraServer.Client) {
        self.init(
            id: client.id,
            number: client.number,
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color,
        )
    }
}

extension ListingPickup {
    static let december = ListingPickup(id: "pickup-dec", pickedUpOn: "2026-12-01")
    static let january = ListingPickup(id: "pickup-jan", pickedUpOn: "2027-01-05")

    init(_ pickup: FakeListoraServer.Pickup) {
        self.init(id: pickup.id, pickedUpOn: pickup.pickedUpOn)
    }
}

/// The clients and pickups "Listing for" reads, answered from memory: a test sets what Listora
/// has, or makes it unreachable.
final class FakeClientsSource: ListingClientsSource {
    struct State {
        var clients: [ListingClient] = []
        var pickups: [String: [ListingPickup]] = [:]
        /// Set: every read fails with it, as with no internet.
        var failure: APIFailure?
        var clientReads = 0
        var pickupReads: [String] = []
        /// Each pickup started, in order: whose, the day, and the request's key.
        var pickupStarts: [PickupStart] = []
    }

    struct PickupStart: Equatable {
        var clientID: String
        var day: String
        var key: String
    }

    let state: Mutex<State>

    init(clients: [ListingClient] = [], pickups: [String: [ListingPickup]] = [:]) {
        state = Mutex(State(clients: clients, pickups: pickups))
    }

    func set(_ change: @Sendable (inout State) -> Void) {
        state.withLock { change(&$0) }
    }

    var clientReads: Int {
        state.withLock(\.clientReads)
    }

    func clients() async throws(APIFailure) -> [ListingClient] {
        let (clients, failure) = state.withLock { state in
            state.clientReads += 1
            return (state.clients, state.failure)
        }
        if let failure {
            throw failure
        }
        return clients
    }

    func pickups(clientID: String) async throws(APIFailure) -> [ListingPickup]? {
        let (pickups, known, failure) = state.withLock { state in
            state.pickupReads.append(clientID)
            return (state.pickups[clientID], state.clients.contains { $0.id == clientID }, state.failure)
        }
        if let failure {
            throw failure
        }
        return known ? pickups ?? [] : nil
    }

    var pickupStarts: [PickupStart] {
        state.withLock(\.pickupStarts)
    }

    /// Records the pickup like the server: the newest day first, and the same key answers the
    /// pickup it made before.
    func startPickup(clientID: String, day: String, idempotencyKey: String) async throws(APIFailure) -> ListingPickup? {
        let (pickup, failure) = state.withLock { state -> (ListingPickup?, APIFailure?) in
            state.pickupStarts.append(PickupStart(clientID: clientID, day: day, key: idempotencyKey))
            if let failure = state.failure {
                return (nil, failure)
            }
            guard state.clients.contains(where: { $0.id == clientID }) else { return (nil, nil) }
            let id = "pickup-\(idempotencyKey)"
            if let made = state.pickups[clientID]?.first(where: { $0.id == id }) {
                return (made, nil)
            }
            let pickup = ListingPickup(id: id, pickedUpOn: day)
            state.pickups[clientID] = ([pickup] + (state.pickups[clientID] ?? []))
                .sorted { $0.pickedUpOn > $1.pickedUpOn }
            return (pickup, nil)
        }
        if let failure {
            throw failure
        }
        return pickup
    }
}

extension DraftStore {
    /// A haul of `items` items for `owner`, front, back, and tag each, grouped and confirmed.
    func confirmedBag(
        for owner: ListingOwner,
        items: Int = 3,
    ) throws -> (batch: BatchRecord, drafts: [DraftRecord]) {
        let batch = try createBatch(owner: owner)
        let signals = (0 ..< items).flatMap { item in
            [
                ShotSignals(featurePrint: [Float(item) * 2, 0, 0], tagLikelihood: 0),
                ShotSignals(featurePrint: [Float(item) * 2 + 0.1, 0, 0], tagLikelihood: 0),
                ShotSignals(featurePrint: [9, 9, 9], tagLikelihood: 1),
            ]
        }
        try addShots(signals, to: batch.id)
        try groupUngroupedShots(in: batch.id)
        return try (batch, confirmStacks(in: batch.id))
    }
}

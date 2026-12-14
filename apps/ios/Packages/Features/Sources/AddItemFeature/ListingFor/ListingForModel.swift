import APIClient
import Foundation
import Observation
import os

/// "Listing for" (docs/features/batch.md): whose the items the seller adds are. The choice, a
/// client and the pickup the bag came in, or the seller's own, is made once and stays for every
/// item until they switch, across relaunches. The clients and pickups last read from Listora are
/// kept with it, so the choice can be made and changed with no internet.
///
/// An account with no clients never sees it: every new item is the seller's own.
@MainActor
@Observable
final class ListingForModel {
    private let store: DraftStore
    private let source: any ListingClientsSource
    private let log = Logger(subsystem: "com.listora.app", category: "listing-for")

    /// The account's clients as last read, by number.
    private(set) var clients: [ListingClient]
    /// Each client's pickups as last read, the newest day first, by the client's id.
    private(set) var pickups: [String: [ListingPickup]]
    /// The seller's choice; nil until they have made one.
    private(set) var choice: ListingOwner?
    private(set) var isLoading = false
    /// The last read of the clients failed: why. The clients read before still show.
    private(set) var problem: String?
    /// The client whose new pickup is being recorded; nil while none is.
    private(set) var startingPickupOf: String?
    /// Why the last new pickup could not be started.
    private(set) var pickupProblem: String?
    /// The key of each pickup being started, by client and day, kept until it goes through: asking
    /// again after a lost answer never makes a second pickup.
    private var pickupKeys: [String: String] = [:]

    init(store: DraftStore, source: any ListingClientsSource) {
        self.store = store
        self.source = source
        let record = (try? store.listingFor()) ?? ListingForRecord()
        clients = record.clients
        pickups = record.pickups
        choice = record.choice
    }

    // MARK: The choice

    /// Whose a new draft or batch is: the choice, and the seller's own while none was made.
    var owner: ListingOwner {
        choice ?? .own
    }

    /// The account has clients, or the seller chose one before: the Add Item tab shows the choice.
    var isShown: Bool {
        !clients.isEmpty || choice?.client != nil
    }

    /// The account has clients and the seller has not said yet whose the next items are: adding
    /// waits for the choice, so a client's bag is never listed as the seller's own by default.
    var needsChoice: Bool {
        choice == nil && !clients.isEmpty
    }

    /// A pickup of the chosen client newer than the one chosen (or any, when none is chosen):
    /// the seller is probably listing the new bag.
    var newerPickup: ListingPickup? {
        guard let client = choice?.client, let newest = pickups[client.id]?.first else { return nil }
        guard let chosen = choice?.pickup else { return newest }
        // Days are `yyyy-MM-dd`, which sort as they read.
        return newest.id != chosen.id && newest.pickedUpOn > chosen.pickedUpOn ? newest : nil
    }

    /// Keeps the seller's choice: it stays for every item until they switch.
    func choose(_ owner: ListingOwner) {
        choice = owner
        persist { $0.choice = owner }
    }

    // MARK: Reading the clients

    /// Reads the clients, and the chosen client's pickups, from Listora. A choice whose client is
    /// gone is asked for again; one whose pickup is gone goes on without a pickup, which the Add
    /// Item tab says. With no internet, what was read before stays.
    func refresh() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let clients = try await source.clients()
            var read: (clientID: String, pickups: [ListingPickup])?
            if let chosen = choice?.client, clients.contains(where: { $0.id == chosen.id }),
               let pickups = try await source.pickups(clientID: chosen.id)
            {
                read = (chosen.id, pickups)
            }
            apply(clients: clients, pickupsRead: read)
            problem = nil
        } catch where error.isUnauthenticated {
            // Signed out: nothing to read, and nothing to say about it here.
        } catch {
            log.error("Reading the clients failed: \(error.code, privacy: .public)")
            problem = "Couldn't check your clients: \(error.message)"
        }
    }

    /// A client's pickups for the choice, the newest day first: read from Listora now, or the ones
    /// read before when it cannot be reached.
    func loadPickups(of client: ListingClient) async -> [ListingPickup] {
        await readPickups(of: client) ?? pickups[client.id] ?? []
    }

    /// A client's pickups as Listora has them now, the newest day first, kept for the next time;
    /// nil when Listora cannot be reached, which ``problem`` then says.
    func readPickups(of client: ListingClient) async -> [ListingPickup]? {
        do {
            let read = try await source.pickups(clientID: client.id) ?? []
            pickups[client.id] = read
            persist { $0.pickups[client.id] = read }
            problem = nil
            return read
        } catch {
            if !error.isUnauthenticated {
                problem = "Couldn't check this client's pickups: \(error.message)"
            }
            return nil
        }
    }

    // MARK: New pickup

    /// Today, as the server keeps a pickup's day.
    var today: String {
        ListingPickup.dayString(store.now())
    }

    /// Whether "New pickup" is offered for `client`: not once their newest pickup is today's,
    /// which is the bag being listed.
    func offersNewPickup(for client: ListingClient) -> Bool {
        pickups[client.id]?.first?.pickedUpOn != today
    }

    /// Stops saying why the last new pickup could not be started: the choice was opened again.
    func dismissPickupProblem() {
        pickupProblem = nil
    }

    /// "New pickup" where the bag is being listed (docs/features/batch.md): records a pickup of
    /// `client` today, which starts the bag's 90 days, and keeps it as the client's newest. A
    /// pickup the client already has today is answered instead of a second one. Nil when it could
    /// not be started, which ``pickupProblem`` says: starting one needs Listora.
    func startPickup(of client: ListingClient) async -> ListingPickup? {
        guard startingPickupOf == nil else { return nil }
        let day = today
        if let existing = pickups[client.id]?.first(where: { $0.pickedUpOn == day }) {
            return existing
        }
        startingPickupOf = client.id
        pickupProblem = nil
        defer { startingPickupOf = nil }
        let slot = "\(client.id)/\(day)"
        let key = pickupKeys[slot] ?? UUID().uuidString.lowercased()
        pickupKeys[slot] = key
        do {
            guard let pickup = try await source.startPickup(clientID: client.id, day: day, idempotencyKey: key) else {
                pickupKeys[slot] = nil
                // The clients as they are now, without the one who is gone.
                await refresh()
                pickupProblem = "\(client.label) is no longer in Listora."
                return nil
            }
            pickupKeys[slot] = nil
            // Days are `yyyy-MM-dd`, which sort as they read; the newest day first.
            let kept = ([pickup] + (pickups[client.id] ?? []).filter { $0.id != pickup.id })
                .sorted { $0.pickedUpOn > $1.pickedUpOn }
            pickups[client.id] = kept
            persist { $0.pickups[client.id] = kept }
            return pickup
        } catch {
            if !error.isUnauthenticated {
                log.error("Starting a pickup failed: \(error.code, privacy: .public)")
                pickupProblem = "Couldn't start the pickup: \(error.message)"
            }
            return nil
        }
    }

    /// Forgets the choice and the clients (signing out): whoever signs in next has their own.
    func forget() {
        clients = []
        pickups = [:]
        choice = nil
        problem = nil
        pickupProblem = nil
        pickupKeys = [:]
        do {
            try store.forgetListingFor()
        } catch {
            log.error("Forgetting the listing-for choice failed: \(String(describing: error), privacy: .public)")
        }
    }

    /// `pickupsRead`: one client's pickups read with the clients. The seller may have switched
    /// while they were read, so they are kept for that client, whoever is chosen now.
    private func apply(clients: [ListingClient], pickupsRead: (clientID: String, pickups: [ListingPickup])?) {
        let known = Set(clients.map(\.id))
        var pickups = pickups.filter { known.contains($0.key) }
        if let pickupsRead {
            pickups[pickupsRead.clientID] = pickupsRead.pickups
        }
        var choice = choice
        if let chosen = choice?.client {
            if let current = clients.first(where: { $0.id == chosen.id }) {
                // The client as they are now: a new name, letters, or color.
                choice?.client = current
                if let pickup = choice?.pickup, pickupsRead?.clientID == current.id {
                    choice?.pickup = pickupsRead?.pickups.first { $0.id == pickup.id }
                }
            } else {
                choice = nil
            }
        }
        self.clients = clients
        self.pickups = pickups
        self.choice = choice
        let kept = ListingForRecord(choice: choice, clients: clients, pickups: pickups, clientsReadAt: store.now())
        persist { $0 = kept }
    }

    private func persist(_ change: @escaping @Sendable (inout ListingForRecord) -> Void) {
        do {
            try store.updateListingFor(change)
        } catch {
            log.error("Saving the listing-for choice failed: \(String(describing: error), privacy: .public)")
        }
    }
}

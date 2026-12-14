import APIClient
import Core
import DesignSystem
import Foundation
import Observation

/// The 90-day clock of one client's pickups, or of every client's: the pickups with their dates
/// and days left, the heads-up list, the Give back list, and the items given back that are still
/// listed. Every load asks the server, which reads the clock on the seller's own day, so nothing
/// here counts days.
@MainActor
@Observable
final class PickupClockModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// No session: nothing is asked of the server until the seller signs in.
        case signedOut
        /// The clock could not be loaded; `message` is safe to show.
        case failed(message: String)
    }

    /// The client whose pickups these are; nil for every client's together.
    let clientID: String?
    private(set) var phase: Phase = .loading
    /// Set while the clock shown is the copy saved on this device, with no connection. Its days
    /// left are still counted from today.
    private(set) var savedCopy: SavedCopy?
    private(set) var pickups: [PickupCardContent] = []
    private(set) var giveBack: [PickupItemContent] = []
    private(set) var headsUp: [PickupItemContent] = []
    private(set) var stillListed: [PickupItemContent] = []
    /// The clients a new pickup can be for, when the screen is every client's.
    private(set) var clients: [ClientReference] = []
    /// Giving items back, and what the latest return did.
    let returns: PickupReturns
    /// True while a new pickup is being saved.
    private(set) var isSavingPickup = false
    /// Why the new pickup could not be saved, safe to show.
    var pickupError: String?

    private let service: any PickupsService
    private let summary: PickupsSummary?
    private let isSignedIn: @MainActor () -> Bool
    private let now: @MainActor () -> Date
    private let timeZone: @MainActor () -> TimeZone
    private let newKey: @MainActor () -> String
    private var hasLoaded = false
    /// The key of the pickup being saved, kept for its retries so it is never added twice.
    private var pickupKey: String?

    init(
        clientID: String?,
        service: any PickupsService,
        summary: PickupsSummary? = nil,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        now: @escaping @MainActor () -> Date = { Date() },
        timeZone: @escaping @MainActor () -> TimeZone = { .current },
        newKey: @escaping @MainActor () -> String = { UUID().uuidString },
    ) {
        self.clientID = clientID
        self.service = service
        self.summary = summary
        self.isSignedIn = isSignedIn
        self.now = now
        self.timeZone = timeZone
        self.newKey = newKey
        returns = PickupReturns(service: service, timeZone: timeZone, newKey: newKey)
    }

    /// The pickups that still need the seller.
    var openPickups: [PickupCardContent] {
        pickups.filter(\.isOpen)
    }

    /// The pickups whose items all sold or went back.
    var finishedPickups: [PickupCardContent] {
        pickups.filter { !$0.isOpen }
    }

    /// True once loaded with no pickup at all.
    var isEmpty: Bool {
        phase == .loaded && pickups.isEmpty && stillListed.isEmpty
    }

    /// Loads the clock. Keeps what is on screen while it loads, and keeps it when a later load
    /// fails, so a dropped connection never blanks the screen.
    func load() async {
        guard isSignedIn() else {
            clear()
            phase = .signedOut
            return
        }
        if !hasLoaded {
            phase = .loading
        }
        do {
            let zone = timeZone().identifier
            let read = try await OfflineRead.saved { try await service.clock(clientID: clientID, timeZone: zone) }
            let clock = read.value
            savedCopy = SavedCopy(savedAt: read.savedAt)
            let now = now()
            pickups = clock.pickups.map { PickupCardContent($0, now: now) }
            giveBack = clock.giveBack.map(PickupItemContent.init)
            headsUp = clock.headsUp.map(PickupItemContent.init)
            stillListed = clock.stillListed.map(PickupItemContent.init)
            hasLoaded = true
            phase = .loaded
            summary?.note(clock.pickups)
            if clientID == nil {
                summary?.update(giveBack: giveBack.count, stillListed: stillListed.count)
            }
        } catch {
            if error.isUnauthenticated {
                clear()
                phase = .signedOut
            } else if !hasLoaded {
                phase = .failed(message: error.message)
            }
        }
    }

    /// Loads the clients a new pickup can be for; only the screen of every client needs them.
    /// Best effort: without them the screen offers no new pickup, and the next load tries again.
    func loadClients() async {
        guard clientID == nil, isSignedIn() else { return }
        if let loaded = try? await OfflineRead.saved({ try await service.clients() }).value {
            clients = loaded
        }
    }

    /// Marks the item as given back, then reads the lists again.
    func returnItem(_ item: PickupItemContent) async {
        await returns.returnItem(item)
        await load()
    }

    /// Takes back the latest return, then reads the lists again.
    func undoLastReturn() async {
        await returns.undoLast()
        await load()
    }

    /// Records a pickup made on `day` for the client; true once it is saved and the clock read
    /// again.
    func createPickup(clientID: String, day: Date) async -> Bool {
        guard !isSavingPickup else { return false }
        isSavingPickup = true
        defer { isSavingPickup = false }
        pickupError = nil
        let key = pickupKey ?? newKey()
        pickupKey = key
        do {
            try await service.createPickup(
                clientID: clientID, day: PickupDay.string(from: day), idempotencyKey: key,
            )
            pickupKey = nil
        } catch {
            if error.statusCode != nil {
                pickupKey = nil
            }
            pickupError = error.message
            return false
        }
        await load()
        return true
    }

    private func clear() {
        pickups = []
        giveBack = []
        headsUp = []
        stillListed = []
        clients = []
        returns.clear()
        savedCopy = nil
        hasLoaded = false
    }
}

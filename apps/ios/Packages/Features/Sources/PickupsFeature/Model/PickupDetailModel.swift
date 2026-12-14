import APIClient
import Core
import Foundation
import Observation

/// One pickup: its dates and days left, and every item that came in it with its place on the
/// clock. The seller can give an item back from here before its 90 days end, move the pickup's
/// day, and delete a pickup nothing came in.
@MainActor
@Observable
final class PickupDetailModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// The pickup could not be loaded; `message` is safe to show.
        case failed(message: String)
    }

    let pickupID: String
    let clientID: String
    private(set) var phase: Phase = .loading
    /// Set while the pickup shown is the copy saved on this device, with no connection.
    private(set) var savedCopy: SavedCopy?
    private(set) var pickup: PickupCardContent?
    private(set) var items: [PickupItemContent] = []
    let returns: PickupReturns
    /// True while the day is being changed or the pickup deleted.
    private(set) var isSaving = false
    /// Why the day could not be changed or the pickup deleted, safe to show.
    var changeError: String?

    private let service: any PickupsService
    private let summary: PickupsSummary?
    private let now: @MainActor () -> Date
    private let timeZone: @MainActor () -> TimeZone

    init(
        pickupID: String,
        clientID: String,
        service: any PickupsService,
        summary: PickupsSummary? = nil,
        now: @escaping @MainActor () -> Date = { Date() },
        timeZone: @escaping @MainActor () -> TimeZone = { .current },
        newKey: @escaping @MainActor () -> String = { UUID().uuidString },
    ) {
        self.pickupID = pickupID
        self.clientID = clientID
        self.service = service
        self.summary = summary
        self.now = now
        self.timeZone = timeZone
        returns = PickupReturns(service: service, timeZone: timeZone, newKey: newKey)
    }

    /// The items still with the seller, unsold.
    var itemsOut: [PickupItemContent] {
        items.filter(\.canReturn)
    }

    /// The items that sold or went back.
    var itemsDone: [PickupItemContent] {
        items.filter { !$0.canReturn }
    }

    /// Loads the pickup, keeping what is on screen when a later load fails.
    func load() async {
        do {
            let zone = timeZone().identifier
            let read = try await OfflineRead.saved { try await service.pickup(id: pickupID, timeZone: zone) }
            let detail = read.value
            savedCopy = SavedCopy(savedAt: read.savedAt)
            pickup = PickupCardContent(detail.pickup, now: now())
            summary?.note([detail.pickup])
            items = detail.items.map(PickupItemContent.init)
            phase = .loaded
        } catch {
            if pickup == nil {
                phase = .failed(message: error.message)
            }
        }
    }

    func returnItem(_ item: PickupItemContent) async {
        await returns.returnItem(item)
        await load()
    }

    func undoLastReturn() async {
        await returns.undoLast()
        await load()
    }

    /// Moves the pickup to `day`, and with it every date of its clock; true once saved.
    func changeDay(to day: Date) async -> Bool {
        guard !isSaving else { return false }
        isSaving = true
        defer { isSaving = false }
        changeError = nil
        do {
            try await service.changeDay(ofPickup: pickupID, clientID: clientID, to: PickupDay.string(from: day))
        } catch {
            changeError = error.message
            return false
        }
        await load()
        return true
    }

    /// Deletes the pickup, which the server allows only while nothing came in it; true once gone.
    func delete() async -> Bool {
        guard !isSaving else { return false }
        isSaving = true
        defer { isSaving = false }
        changeError = nil
        do {
            try await service.deletePickup(id: pickupID, clientID: clientID)
            return true
        } catch {
            changeError = error.message
            return false
        }
    }
}

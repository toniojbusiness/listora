import APIClient
import Foundation
import Observation

/// What the rest of the app shows of the clock, kept from the latest reads of it: the line under
/// Pickups in Settings > Business (how many items are due back), and each pickup's days left,
/// which Inventory's photo cards show on the items that came in it. The days are the server's
/// words; nothing here counts one.
@MainActor
@Observable
final class PickupsSummary {
    /// "3 items to give back", or nil while there is nothing to say.
    private(set) var text: String?
    private(set) var needsAttention = false
    /// Each pickup's days left as the server last said them, by pickup id.
    private(set) var daysLeft: [String: DaysLeftTag] = [:]

    private let service: any PickupsService
    private let isSignedIn: @MainActor () -> Bool
    private let timeZone: @MainActor () -> TimeZone

    init(
        service: any PickupsService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        timeZone: @escaping @MainActor () -> TimeZone = { .current },
    ) {
        self.service = service
        self.isSignedIn = isSignedIn
        self.timeZone = timeZone
    }

    /// Reads every client's clock for the row's line. Best effort: a failure keeps the line it had.
    func refresh() async {
        guard isSignedIn() else {
            clear()
            return
        }
        let zone = timeZone().identifier
        guard let clock = try? await OfflineRead.saved({ try await service.clock(clientID: nil, timeZone: zone) }).value
        else { return }
        update(giveBack: clock.giveBack.count, stillListed: clock.stillListed.count)
        note(clock.pickups)
    }

    /// Keeps the days left of the pickups a clock read named.
    func note(_ pickups: [ClockPickup]) {
        for pickup in pickups {
            daysLeft[pickup.id] = DaysLeftTag(label: pickup.daysLeftLabel, stage: pickup.stage.value1)
        }
    }

    /// The days left of an item that came in `pickupID`, for its photo card; nil for an item off
    /// the clock (sold, given back, or in no pickup) and for a pickup not read yet.
    func cardTag(pickupID: String?, isReturned: Bool, isSold: Bool) -> DaysLeftTag? {
        guard let pickupID, !isReturned, !isSold else { return nil }
        return daysLeft[pickupID]
    }

    func update(giveBack: Int, stillListed: Int) {
        needsAttention = giveBack > 0 || stillListed > 0
        text = if giveBack > 0 {
            giveBack == 1 ? "1 item to give back" : "\(giveBack) items to give back"
        } else if stillListed > 0 {
            stillListed == 1 ? "1 returned item is still listed" : "\(stillListed) returned items are still listed"
        } else {
            nil
        }
    }

    /// Forgets the line when the session ends, so the next person sees none of it.
    func clear() {
        text = nil
        needsAttention = false
        daysLeft = [:]
    }
}

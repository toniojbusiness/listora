import APIClient
import Foundation
import Observation

/// What giving an item back did, for the banner that says so: the item, and each live listing's
/// outcome in the server's words.
struct ReturnOutcome: Equatable {
    let itemID: String
    /// "JR044 returned".
    let title: String
    /// One sentence per live listing, or that it had none.
    let message: String
    /// True when a listing is still up and needs the seller.
    let needsSeller: Bool

    init(item: PickupItemContent, result: ItemReturnResult) {
        itemID = item.id
        title = "\(item.code ?? item.name) returned"
        message = result.listings.isEmpty
            ? "It had no live listing to take down."
            : result.listings.map(\.message).joined(separator: " ")
        needsSeller = result.listings.contains { $0.outcome.value1 != .ending }
    }
}

/// Giving items back: "Returned" on an item sends it to the server, which records the day and
/// takes the item's listings down, and the answer (what happened to each listing) stays until
/// the seller dismisses it or undoes the return. One item at a time.
@MainActor
@Observable
final class PickupReturns {
    /// The item whose return, or its undo, is being sent.
    private(set) var busyItemID: String?
    /// What the latest return did.
    private(set) var last: ReturnOutcome?
    /// Why the latest return or undo failed, safe to show.
    var failureMessage: String?

    private let service: any PickupsService
    private let timeZone: @MainActor () -> TimeZone
    private let newKey: @MainActor () -> String
    /// The key of each return being sent, kept for its retries so a listing is never ended twice.
    private var keys: [String: String] = [:]

    init(
        service: any PickupsService,
        timeZone: @escaping @MainActor () -> TimeZone = { .current },
        newKey: @escaping @MainActor () -> String = { UUID().uuidString },
    ) {
        self.service = service
        self.timeZone = timeZone
        self.newKey = newKey
    }

    /// Marks the item as given back today. The same tap sent again after a dropped connection
    /// reuses its key; a refusal ends that try.
    func returnItem(_ item: PickupItemContent) async {
        guard busyItemID == nil else { return }
        busyItemID = item.id
        defer { busyItemID = nil }
        failureMessage = nil
        let key = keys[item.id] ?? newKey()
        keys[item.id] = key
        do {
            let result = try await service.returnItem(
                id: item.id, timeZone: timeZone().identifier, idempotencyKey: key,
            )
            keys[item.id] = nil
            last = ReturnOutcome(item: item, result: result)
        } catch {
            if error.statusCode != nil {
                keys[item.id] = nil
            }
            failureMessage = error.message
        }
    }

    /// Takes back the latest return, for an item marked by mistake. Nothing is relisted.
    func undoLast() async {
        guard let outcome = last, busyItemID == nil else { return }
        busyItemID = outcome.itemID
        defer { busyItemID = nil }
        failureMessage = nil
        do {
            try await service.undoReturn(itemID: outcome.itemID)
            last = nil
        } catch {
            failureMessage = error.message
        }
    }

    func dismiss() {
        last = nil
    }

    func clear() {
        last = nil
        failureMessage = nil
        keys = [:]
    }
}

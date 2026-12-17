import APIClient
import Core
import Foundation
import Observation

/// The Money screen: for the chosen month, what every client is owed (`getPayday`), the seller's
/// take-home (`getTakeHome`), and the supplies log (`getSuppliesLog`). Every number comes from the
/// server; the app computes none of them. Changing the month reads all three again; an answer
/// for a month no longer chosen is dropped.
@MainActor
@Observable
final class MoneyModel {
    private(set) var month: StatementMonth
    private(set) var payday: Payday?
    private(set) var takeHome: TakeHome?
    private(set) var supplies: SuppliesLog?
    private(set) var phase: LoadPhase = .loading
    /// Set while what is shown is the copy saved on this device, with no connection: the oldest
    /// of the three reads.
    private(set) var savedCopy: SavedCopy?
    /// A supplies purchase on its way to the server, or one being removed.
    private(set) var isSavingSupply = false
    let calendar: Calendar
    private let service: any ConsignmentService
    private let now: @MainActor () -> Date
    private let isSignedIn: @MainActor () -> Bool

    init(
        service: any ConsignmentService,
        calendar: Calendar = .current,
        now: @escaping @MainActor () -> Date = { Date() },
        isSignedIn: @escaping @MainActor () -> Bool = { true },
    ) {
        self.service = service
        self.calendar = calendar
        self.now = now
        self.isSignedIn = isSignedIn
        month = StatementMonth.containing(now(), calendar: calendar)
    }

    var timeZone: String {
        calendar.timeZone.identifier
    }

    /// The month that contains today: the latest one there is anything to show for.
    var currentMonth: StatementMonth {
        StatementMonth.containing(now(), calendar: calendar)
    }

    var canStepForward: Bool {
        month < currentMonth
    }

    /// What is shown is for the chosen month (not one still loading).
    var isCurrent: Bool {
        payday?.month == month.id && takeHome?.month == month.id && supplies?.month == month.id
    }

    /// The seller's today, `2026-12-13`.
    var today: String {
        DayText.day(of: now(), calendar: calendar)
    }

    func load() async {
        guard isSignedIn() else {
            forget()
            phase = .signedOut
            return
        }
        let requested = month
        if !isCurrent {
            phase = .loading
        }
        let service = service
        let zone = timeZone
        async let paydayAnswer = attempt { () async throws(APIFailure) in
            try await OfflineRead.saved { try await service.payday(month: requested.id, timeZone: zone) }
        }
        async let takeHomeAnswer = attempt { () async throws(APIFailure) in
            try await OfflineRead.saved { try await service.takeHome(month: requested.id, timeZone: zone) }
        }
        async let suppliesAnswer = attempt { () async throws(APIFailure) in
            try await OfflineRead.saved { try await service.supplies(month: requested.id) }
        }
        let answers = await (paydayAnswer, takeHomeAnswer, suppliesAnswer)
        guard requested == month else { return }
        switch answers {
        case let (.success(payday), .success(takeHome), .success(supplies)):
            self.payday = payday.value
            self.takeHome = takeHome.value
            self.supplies = supplies.value
            let saved = [payday.savedAt, takeHome.savedAt, supplies.savedAt].compactMap(\.self)
            savedCopy = SavedCopy(savedAt: saved.min())
            phase = .loaded
        case let (.failure(failure), _, _), let (_, .failure(failure), _), let (_, _, .failure(failure)):
            phase = .failed(message: failure.message)
        }
    }

    /// The previous (`-1`) or next (`1`) month, never past the one that contains today.
    func step(_ steps: Int) async {
        guard steps < 0 || canStepForward else { return }
        month = month.shifted(by: steps)
        await load()
    }

    /// Records a supplies purchase under the log's category. Returns why it was refused, in the
    /// server's words, or nil once the log and the take-home show it.
    func addSupply(_ purchase: SupplyPurchase, idempotencyKey: String) async -> String? {
        guard !isSavingSupply, let category = supplies?.category else { return nil }
        isSavingSupply = true
        defer { isSavingSupply = false }
        do {
            _ = try await service.addSupply(purchase, category: category, idempotencyKey: idempotencyKey)
        } catch {
            return error.message
        }
        await load()
        return nil
    }

    /// Changes a purchase she opened, under the log's category. Returns why it was refused, in
    /// the server's words, or nil once the log and the take-home show the change.
    func changeSupply(id: String, to purchase: SupplyPurchase) async -> String? {
        guard !isSavingSupply, let category = supplies?.category else { return nil }
        isSavingSupply = true
        defer { isSavingSupply = false }
        do {
            _ = try await service.changeSupply(id: id, to: purchase, category: category)
        } catch {
            return error.message
        }
        await load()
        return nil
    }

    /// Removes a purchase recorded by mistake.
    func deleteSupply(id: String) async -> String? {
        guard !isSavingSupply else { return nil }
        isSavingSupply = true
        defer { isSavingSupply = false }
        do {
            try await service.deleteSupply(id: id)
        } catch {
            return error.message
        }
        await load()
        return nil
    }

    /// Drops what was read, for the next person to sign in.
    func forget() {
        payday = nil
        takeHome = nil
        supplies = nil
        savedCopy = nil
    }
}

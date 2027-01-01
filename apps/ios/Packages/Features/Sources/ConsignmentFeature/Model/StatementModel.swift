import APIClient
import Core
import Foundation
import Observation

/// One client's statement for a month (`getClientStatement`): each item sold, its split, any
/// return taken off, and the total owed. An open statement is the sales as they are now; marking
/// it paid freezes it. Every amount and sentence is the server's.
@MainActor
@Observable
final class StatementModel {
    let clientID: String
    let month: String
    private(set) var statement: ClientStatement?
    private(set) var phase: LoadPhase = .loading
    /// Set while the statement shown is the copy saved on this device, with no connection.
    private(set) var savedCopy: SavedCopy?
    /// A payout, an undo, or a typed payout on its way to the server.
    private(set) var isSaving = false
    private let service: any ConsignmentService
    let calendar: Calendar
    private let now: @MainActor () -> Date
    private let isSignedIn: @MainActor () -> Bool
    /// One key per payment as filled in, so a retry after a lost answer pays once.
    private var paymentKey = UUID().uuidString.lowercased()
    private var keyedPayment: StatementPaymentRequest?

    init(
        clientID: String,
        month: String,
        service: any ConsignmentService,
        calendar: Calendar = .current,
        now: @escaping @MainActor () -> Date = { Date() },
        isSignedIn: @escaping @MainActor () -> Bool = { true },
    ) {
        self.clientID = clientID
        self.month = month
        self.service = service
        self.calendar = calendar
        self.now = now
        self.isSignedIn = isSignedIn
    }

    var timeZone: String {
        calendar.timeZone.identifier
    }

    /// The seller's today, `2026-12-13`: the latest day a payout can be dated.
    var today: String {
        DayText.day(of: now(), calendar: calendar)
    }

    /// `2026-12-05` for the day `date` falls on in the seller's time zone.
    func dayText(_ date: Date) -> String {
        DayText.day(of: date, calendar: calendar)
    }

    /// The year the statement's days are shown without.
    var year: Int? {
        StatementMonth(month)?.year
    }

    /// Open, with a total to pay and no line still estimated: "Mark paid" is offered. Never from
    /// a saved copy: paying is done on the statement as the server has it now.
    var canPay: Bool {
        isPayable && savedCopy == nil
    }

    /// The statement could be marked paid, but for the connection: the screen says so.
    var payNeedsInternet: Bool {
        isPayable && savedCopy != nil
    }

    private var isPayable: Bool {
        guard let statement else { return false }
        return statement.status.isOpen && statement.payBlocker == nil
    }

    func load() async {
        guard isSignedIn() else {
            statement = nil
            phase = .signedOut
            return
        }
        if statement == nil {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved {
                try await service.statement(clientID: clientID, month: month, timeZone: timeZone)
            }
            statement = read.value
            savedCopy = SavedCopy(savedAt: read.savedAt)
            phase = .loaded
        } catch {
            phase = .failed(message: error.message)
        }
    }

    /// Marks the statement paid on `paidOn` for the total shown. Returns why it was refused, in
    /// the server's words, or nil once it is paid. A statement that changed since it was shown is
    /// refused and read again, so the seller sees the new total before paying it.
    func pay(paidOn: String, note: String) async -> String? {
        guard !isSaving, let statement, canPay else { return nil }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let payment = StatementPaymentRequest(
            paidOn: paidOn,
            timeZone: timeZone,
            expectedTotal: statement.totals.clientTotal,
            note: trimmed.isEmpty ? nil : trimmed,
        )
        if payment != keyedPayment {
            keyedPayment = payment
            paymentKey = UUID().uuidString.lowercased()
        }
        isSaving = true
        defer { isSaving = false }
        do {
            self.statement = try await service.payStatement(
                clientID: clientID,
                month: month,
                payment: payment,
                idempotencyKey: paymentKey,
            )
            savedCopy = nil
            phase = .loaded
            return nil
        } catch {
            if error.knownCode == .versionConflict || error.knownCode == .invalidStateTransition {
                await load()
            }
            return error.message
        }
    }

    /// Corrects a paid statement's day and note without undoing the payout: only what differs
    /// from the payout is sent, and the amount stays as it was paid. Returns why it was refused,
    /// in the server's words, or nil once the statement shows the correction (or nothing differed).
    func correctPayout(paidOn: String, note: String) async -> String? {
        guard !isSaving, let payout = statement?.payout else { return nil }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let day = paidOn == payout.paidOn ? nil : paidOn
        let words = trimmed == (payout.note ?? "") ? nil : trimmed
        guard day != nil || words != nil else { return nil }
        isSaving = true
        defer { isSaving = false }
        do {
            statement = try await service.correctPayout(
                clientID: clientID,
                month: month,
                paidOn: day,
                note: words,
                timeZone: timeZone,
            )
            savedCopy = nil
            return nil
        } catch {
            return error.message
        }
    }

    /// Undoes a payout marked by mistake: the statement is open again.
    func undoPayout() async -> String? {
        guard !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        do {
            try await service.undoPayout(clientID: clientID, month: month)
        } catch {
            return error.message
        }
        keyedPayment = nil
        await load()
        return nil
    }

    /// Types the payout the marketplace showed for a line's sale, which makes its lines final.
    func setPayout(saleID: String, cents: Int64) async -> String? {
        guard !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        do {
            _ = try await service.setSitePayout(saleID: saleID, payoutCents: cents, timeZone: timeZone)
        } catch {
            return error.message
        }
        await load()
        return nil
    }
}

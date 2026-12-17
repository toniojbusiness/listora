import DesignSystem
import ListoraAPI

/// What a statement and its summary both say about where the statement stands.
protocol StatementState {
    var month: String { get }
    var status: Components.Schemas.StatementStatus { get }
    var totals: StatementTotals { get }
    var payBlocker: Components.Schemas.StatementPayBlocker? { get }
    var settledByMonth: String? { get }
    var payout: StatementPayout? { get }
}

extension SaleSplit {
    /// What the split calls the payout kept for the sale: the one she typed, or, once she
    /// corrected the sale's fees instead, the payout those fees come to.
    var sitePayoutLabel: String {
        sitePayoutFromCorrection == true ? "Payout after the fees you corrected" : "Payout you typed"
    }
}

extension ClientStatement: StatementState {}
extension StatementSummary: StatementState {}

extension StatementState {
    /// The few words that say where the statement stands; the amounts and the reason it can't be
    /// paid are the server's. "Paid Dec 5" once marked paid (the seller confirmed it, so it may
    /// look done); "Settled in December" when a later payout covered it; for an open one "Owed",
    /// "2 estimated" while lines wait for their site's payout, or "Nothing owed".
    var standing: (label: String, tone: StatusTone) {
        let year = StatementMonth(month)?.year
        switch status.value1 {
        case .paid:
            let day = payout.map { DayText.short($0.paidOn, year: year) }
            return (day.map { "Paid \($0)" } ?? "Paid", .success)
        case .settled:
            let month = settledByMonth.flatMap(StatementMonth.init)?.name
            return (month.map { "Settled in \($0)" } ?? "Settled", .neutral)
        case .open:
            guard let payBlocker else { return ("Owed", .actionNeeded) }
            switch payBlocker.value1 {
            case .estimatedLines: return ("\(totals.estimatedCount) estimated", .actionNeeded)
            case .noLines, .nothingOwed: return ("Nothing owed", .neutral)
            // A reason this build does not know still stops the payout.
            case nil: return ("Can't be paid yet", .neutral)
            }
        case nil:
            // A status added after this build: shown as closed, with no payout offered.
            return (status.value2 ?? "Closed", .neutral)
        }
    }
}

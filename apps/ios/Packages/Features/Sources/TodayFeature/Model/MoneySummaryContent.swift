import DesignSystem
import Foundation
import ListoraAPI

/// The money summary's words: this week's sales next to last week's, and the profit where the
/// server knows it. A profit the server does not know is never shown as a number. A seller with
/// clients is led with what they keep instead (`TodayMoneyPeriod.keep`), in the server's words.
struct MoneySummaryContent: Equatable {
    struct Comparison: Equatable {
        let text: String
        let systemImage: String
        let tone: StatusTone
    }

    /// One of the lines under what the seller keeps, signed as it enters the sum: "-$36" is
    /// taken off.
    struct KeepPart: Equatable, Identifiable {
        let id: Int
        let label: String
        let amount: String
    }

    /// What the seller keeps of the week once their clients' shares are off: the figure to lead
    /// with and the lines that add up to it, each as the server named it.
    struct Keep: Equatable {
        /// "You keep", or "You keep (estimated)" while a sale it counts has estimated fees.
        let title: String
        let amount: String
        let isLoss: Bool
        let parts: [MoneySummaryContent.KeepPart]
        /// The server's sentence about the figure, for example that it is an estimate.
        let note: String?
    }

    let sales: String
    let itemsSold: String
    let comparison: Comparison
    /// "$64", or nil while no sale's profit is known.
    let profit: String?
    /// Why the profit is missing or partial; nil when every sale is counted.
    let profitNote: String?
    /// For a seller with clients: their own figure, which leads; nil for a seller without.
    let keep: Keep?
    /// False when neither week had a sale, so the summary has nothing to say.
    let hasSales: Bool

    init(_ money: Components.Schemas.TodayMoney) {
        let week = money.thisWeek
        let last = money.lastWeek
        sales = TodayFormatting.money(week.salesTotal)
        itemsSold = week.itemsSold == 1 ? "1 item sold" : "\(week.itemsSold) items sold"
        // A return after payout moves what she keeps in a week with no sale: still worth showing.
        hasSales = week.sales + last.sales > 0
            || [week, last].contains { ($0.keep?.amount?.amountCents ?? 0) != 0 }
        keep = week.keep.flatMap(Keep.init)
        // What is led with is what is compared: her own figure when the server gives both weeks'.
        let amounts = if let kept = week.keep?.amount, let before = last.keep?.amount {
            (kept, before)
        } else {
            (week.salesTotal, last.salesTotal)
        }
        let difference = amounts.0.amountCents - amounts.1.amountCents
        let amount = TodayFormatting.money(.init(amountCents: abs(difference), currency: amounts.0.currency))
        comparison = if difference > 0 {
            Comparison(text: "\(amount) more than last week", systemImage: "arrow.up.right", tone: .success)
        } else if difference < 0 {
            Comparison(text: "\(amount) less than last week", systemImage: "arrow.down.right", tone: .neutral)
        } else {
            Comparison(text: "Same as last week", systemImage: "equal", tone: .neutral)
        }
        profit = week.profit.map(TodayFormatting.money)
        let missing = Int(week.profitPendingSales)
        profitNote = if missing == 0 {
            nil
        } else if week.profit == nil {
            "Shows once each sale's fees and item costs are in."
        } else {
            missing == 1
                ? "Not counting 1 sale whose fees or cost aren't in yet."
                : "Not counting \(missing) sales whose fees or costs aren't in yet."
        }
    }
}

extension MoneySummaryContent.Keep {
    /// Nil when the server left the figure out, which Today's never does.
    init?(_ keep: Components.Schemas.SellerKeep) {
        guard let figure = keep.amount else { return nil }
        title = keep.estimated ? "\(keep.label) (estimated)" : keep.label
        amount = TodayFormatting.money(figure)
        isLoss = figure.amountCents < 0
        parts = keep.parts.enumerated().map { index, part in
            .init(id: index, label: part.label, amount: TodayFormatting.money(part.amount))
        }
        note = keep.note
    }
}

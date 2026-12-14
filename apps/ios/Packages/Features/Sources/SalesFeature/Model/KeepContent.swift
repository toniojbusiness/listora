import DesignSystem
import Foundation
import ListoraAPI
import SwiftUI

typealias SellerKeep = Components.Schemas.SellerKeep

/// What the seller keeps once their clients' shares are off, as the profit dashboard and Reports
/// show it: the figure to lead with and the lines that add up to it. Every word and number is
/// the server's (`SellerKeep`, docs/features/profit.md); the app only formats the amounts. A
/// seller without clients gets none of this and sees the whole profit, as before.
struct KeepContent: Equatable {
    /// One of the lines under the figure, signed as it enters the sum: "-$36.00" is taken off.
    struct Part: Equatable, Identifiable {
        let id: Int
        let label: String
        let amount: String
    }

    /// "You keep".
    let label: String
    /// "You keep", or "You keep (estimated)" while a sale it counts has estimated fees.
    let title: String
    /// "$259.80"; nil when the server left the figure out because it is not final.
    let amount: String?
    let isLoss: Bool
    let parts: [Part]
    /// The server's sentence about the figure: that it is an estimate, or why it is left out.
    let note: String?

    init(_ keep: SellerKeep) {
        label = keep.label
        title = keep.estimated ? "\(keep.label) (estimated)" : keep.label
        amount = keep.amount.map { SaleFormatting.money($0) }
        isLoss = (keep.amount?.amountCents ?? 0) < 0
        parts = keep.parts.enumerated().map { index, part in
            Part(id: index, label: part.label, amount: SaleFormatting.money(part.amount))
        }
        note = keep.note
    }

    /// A month's or marketplace's row in Reports: "You keep $54.00", or what the figure waits for.
    func rowText(feesUnknown: Bool) -> String {
        if let amount {
            return "\(label) \(amount)"
        }
        return feesUnknown ? "\(label) waits for final fees" : "\(label) waits for item costs"
    }
}

/// One line under the figure: its name and its signed amount.
struct KeepPartRow: View {
    let part: KeepContent.Part

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
            Text(part.label)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
            Spacer(minLength: Spacing.sm)
            Text(part.amount)
                .font(Typography.emphasis)
                .foregroundStyle(Palette.textPrimary)
        }
        .accessibilityElement(children: .combine)
    }
}

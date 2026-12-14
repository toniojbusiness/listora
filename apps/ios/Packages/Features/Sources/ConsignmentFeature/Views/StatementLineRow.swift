import DesignSystem
import SwiftUI

/// One line of a split: the item, when and where it sold, what came off first, and each side's
/// share. A line still from estimated fees says so and offers to type the payout its site showed;
/// a return's amounts are negative.
struct StatementLineRow: View {
    let line: ConsignmentLine
    /// The year the line's day is shown without.
    let year: Int?
    /// Opens the payout entry for the line's sale; nil when the line takes none.
    let typePayout: (@MainActor () -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            summary
                .accessibilityElement(children: .combine)
            if let typePayout {
                Button("Type the payout \(line.marketplace.name) showed", action: typePayout)
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .accessibilityIdentifier("statement.line.typePayout")
            }
        }
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(line.name)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(line.detail(year: year))
                        .font(Typography.metadata)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.sm)
                VStack(alignment: .trailing, spacing: 2) {
                    Text(ConsignmentFormatting.money(line.clientShare))
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.textPrimary)
                        .fixedSize()
                    Text("\(ConsignmentFormatting.rate(basisPoints: line.clientShareBasisPoints)) to the client")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                }
            }
            Text(sums)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if !marks.isEmpty {
                FlowLayout(spacing: Spacing.xs) {
                    ForEach(marks, id: \.label) { mark in
                        StatusBadge(mark.label, tone: mark.tone, showsIcon: false)
                    }
                }
            }
        }
    }

    /// "Sold for $100.00, less $10.00 of fees and shipping: $90.00 to share. You keep $54.00."
    private var sums: String {
        let price = ConsignmentFormatting.money(line.salePrice)
        let net = ConsignmentFormatting.money(line.net)
        let seller = ConsignmentFormatting.money(line.sellerShare)
        if line.isReturn {
            return "Takes back the \(ConsignmentFormatting.money(cents: -line.salePrice.amountCents)) sale "
                + "that was paid out: \(net) off what was shared, \(seller) of it yours."
        }
        let off = ConsignmentFormatting.money(cents: line.deductionCents)
        return "Sold for \(price), less \(off) of fees and shipping: \(net) to share. You keep \(seller)."
    }

    private var marks: [(label: String, tone: StatusTone)] {
        var marks: [(label: String, tone: StatusTone)] = []
        if line.isReturn {
            marks.append(("Return", .neutral))
        }
        if line.isEstimated, line.paidWith == nil {
            marks.append(("Estimated fees", .actionNeeded))
        }
        if line.carriedOver == true {
            marks.append(("Carried over", .neutral))
        }
        if let paid = line.paidWith {
            marks.append(("Paid \(DayText.short(paid.paidOn, year: year))", .success))
        }
        return marks
    }
}

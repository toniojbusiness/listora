import DesignSystem
import SwiftUI

/// This week's sales and profit next to last week's. A seller with clients is led with what
/// they keep, the week's sales and the lines that add up to the figure under it.
struct MoneySummaryView: View {
    let money: MoneySummaryContent

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("This week", subtitle: "The last 7 days, next to the 7 before.")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                if let keep = money.keep {
                    keepSummary(keep)
                } else {
                    salesSummary
                }
            }
            .cardStyle(.ruled)
        }
    }

    /// The seller's own figure first, then the week's sales and the lines that add up to it.
    @ViewBuilder
    private func keepSummary(_ keep: MoneySummaryContent.Keep) -> some View {
        VStack(alignment: .leading, spacing: Spacing.xxs) {
            Text(keep.title)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
            HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                Text(keep.amount)
                    .font(Typography.priceLarge)
                    .foregroundStyle(keep.isLoss ? Palette.danger : Palette.textPrimary)
                Spacer(minLength: Spacing.xs)
                Text(money.itemsSold)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
            }
            Label(money.comparison.text, systemImage: money.comparison.systemImage)
                .font(Typography.emphasis)
                .foregroundStyle(money.comparison.tone.color)
            if let note = keep.note {
                Text(note)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.money.keep")
        Divider().overlay(Palette.separator.color)
        VStack(alignment: .leading, spacing: Spacing.xxs) {
            line("Sales", money.sales)
                .accessibilityIdentifier("today.money.sales")
            ForEach(keep.parts) { part in
                line(part.label, part.amount)
                    .accessibilityIdentifier("today.money.keep.part.\(part.id)")
            }
        }
    }

    /// One supporting line: its name and its amount.
    private func line(_ label: String, _ amount: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
            Spacer(minLength: Spacing.xs)
            Text(amount)
                .font(Typography.emphasis)
                .foregroundStyle(Palette.textPrimary)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var salesSummary: some View {
        VStack(alignment: .leading, spacing: Spacing.xxs) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                Text(money.sales)
                    .font(Typography.priceLarge)
                    .foregroundStyle(Palette.textPrimary)
                Spacer(minLength: Spacing.xs)
                Text(money.itemsSold)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
            }
            Label(money.comparison.text, systemImage: money.comparison.systemImage)
                .font(Typography.emphasis)
                .foregroundStyle(money.comparison.tone.color)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.money.sales")
        Divider().overlay(Palette.separator.color)
        VStack(alignment: .leading, spacing: Spacing.xxs) {
            HStack(alignment: .firstTextBaseline) {
                Text("Profit")
                    .font(Typography.body)
                    .foregroundStyle(Palette.textPrimary)
                Spacer(minLength: Spacing.xs)
                Text(money.profit ?? "Not known yet")
                    .font(money.profit == nil ? Typography.subheadline : Typography.price)
                    .foregroundStyle(money.profit == nil ? Palette.textSecondary : Palette.brand)
            }
            if let note = money.profitNote {
                Text(note)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.money.profit")
    }
}

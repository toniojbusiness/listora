import DesignSystem
import ListoraAPI
import SwiftUI

/// The sale's history, once she corrected one of its figures (docs/features/sales.md,
/// "Correcting a sale"): each change in the server's words, with what it was, what it is now,
/// and when, newest first, down to the sale itself.
struct SaleHistorySection: View {
    let entries: [Components.Schemas.ActivityEntry]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("History", subtitle: "What changed on this sale in Listora, newest first.")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                    if index > 0 {
                        Divider()
                    }
                    VStack(alignment: .leading, spacing: Spacing.xxs) {
                        Text(entry.title)
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.textPrimary)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(SaleFormatting.timestamp(entry.at))
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("sale.history.\(index)")
                }
            }
            .cardStyle()
        }
        // The section is found by its name, and each line by its own.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sale.history")
    }
}

import Core
import DesignSystem
import SwiftUI

/// The saved inventory item: its client code (when it has one), title, and price, and how long
/// it took.
struct SavedItemView: View {
    let saved: ReviewFlowModel.SavedItem
    let onDone: () -> Void
    /// List it now: the item, with List everywhere open.
    let onListNow: () -> Void

    var body: some View {
        CenteredScroll { content }
            .background(Palette.background)
            .navigationTitle("Saved")
            .navigationBarTitleDisplayMode(.inline)
            .tabRailHidden()
            .bottomActionBar {
                Button("List it now", systemImage: "tag.fill", action: onListNow)
                    .buttonStyle(.listoraPrimary)
                    .accessibilityIdentifier("saved.listNow")
                Button("Done", action: onDone)
                    .buttonStyle(.listoraSecondary)
                    .accessibilityIdentifier("saved.done")
            }
            .sensoryFeedback(.success, trigger: saved.sku)
    }

    private var content: some View {
        VStack(spacing: Spacing.lg) {
            IconTile(systemImage: "checkmark", tone: .success, size: .hero)
            VStack(spacing: Spacing.xs) {
                Text("Saved to inventory")
                    .font(Typography.title)
                    .foregroundStyle(Palette.textPrimary)
                    .accessibilityAddTraits(.isHeader)
                    // The UI tests' handle on the item: its system code, which no screen shows.
                    .accessibilityIdentifier("saved.item.\(saved.sku)")
                if let title = saved.title {
                    Text(title)
                        .font(Typography.body)
                        .foregroundStyle(Palette.textSecondary)
                        .lineLimit(3)
                }
            }
            .multilineTextAlignment(.center)
            if saved.clientCode != nil || saved.price != nil {
                itemCard
            }
            BinPutAwayView(itemIDs: [saved.itemID], bin: saved.bin)
            if let summary = saved.summary {
                metric(summary)
            }
        }
    }

    /// The client code to write on the item's tag, when the item has one, and the price it was
    /// saved at.
    private var itemCard: some View {
        VStack(spacing: Spacing.sm) {
            if let code = saved.clientCode {
                VStack(spacing: Spacing.xxs) {
                    if let owner = saved.owner {
                        // Whose item the code is for, in the client's color.
                        BrightTag(owner.client.label, style: .client(owner.color))
                            .accessibilityIdentifier("saved.client")
                    }
                    Text("Code")
                        .font(Typography.eyebrow)
                        .tracking(0.6)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityHidden(true)
                    Text(code)
                        .font(Typography.priceLarge)
                        .foregroundStyle(Palette.textPrimary)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                        .textSelection(.enabled)
                        .accessibilityLabel("Code \(code)")
                        .accessibilityIdentifier("saved.code")
                }
                .frame(maxWidth: .infinity)
            }
            if let price = saved.price {
                if saved.clientCode != nil {
                    Divider().overlay(Palette.separator.color)
                }
                HStack(alignment: .firstTextBaseline) {
                    Text("Price")
                        .font(Typography.body)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityHidden(true)
                    Spacer(minLength: Spacing.sm)
                    Text(price)
                        .font(Typography.price)
                        .foregroundStyle(Palette.textPrimary)
                        .accessibilityLabel("Price \(price)")
                        .accessibilityIdentifier("saved.price")
                }
            }
        }
        .cardStyle()
    }

    private func metric(_ summary: InteractionSummary) -> some View {
        let seconds = Int(summary.active.rounded())
        let taps = summary.taps == 1 ? "1 tap" : "\(summary.taps) taps"
        return Label(
            "\(seconds) s of your time, \(taps)",
            systemImage: summary.meetsGoal ? "bolt.fill" : "timer",
        )
        .font(Typography.emphasis)
        .foregroundStyle(summary.meetsGoal ? Palette.brand : Palette.textSecondary)
        .padding(.horizontal, Spacing.sm)
        .padding(.vertical, Spacing.xs)
        .background(summary.meetsGoal ? Palette.brandSoft : Palette.surfaceSecondary, in: Capsule())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("saved.metric")
    }
}

extension ReviewFlowModel {
    /// The item the saved screen shows: its client code, title, price, and bin.
    struct SavedItem: Equatable {
        let itemID: String
        /// The system code: for element identifiers and measurements only, never shown.
        let sku: String
        /// The code the seller sees on the item (docs/features/clients.md), when it has one.
        var clientCode: String?
        let title: String?
        let price: String?
        /// The interaction metric, when this flow measured the item.
        let summary: InteractionSummary?
        /// The bin it is in, when it is in one.
        var bin: BinChoice?
        /// The client the item is sold for; nil for an item that is not a client's.
        var owner: ReviewOwner?
    }
}

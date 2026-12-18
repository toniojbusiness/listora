import DesignSystem
import ListoraAPI
import SwiftUI

/// Edit on a sale, as a sheet: the sale's figures to correct, with Save and Cancel
/// (``SaleEditModel``). It says that only Listora's record changes, and for a sale Listora read
/// from a shop, that the figures came from the shop. `onSaved` gets the sale as it is now.
struct SaleEditView: View {
    @Bindable var model: SaleEditModel
    let onSaved: @MainActor (Sale) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    if let failure = model.failure {
                        Banner("Not saved", message: failure, tone: .failed, identifier: "saleEdit.failure")
                    }
                    Banner("Listora only", message: note, tone: .neutral, identifier: "saleEdit.note")
                    prices
                    PriceField("Shipping the buyer paid", minorUnits: $model.shippingChargedCents)
                        .accessibilityIdentifier("saleEdit.shippingCharged")
                    DatePicker("Day it sold", selection: $model.soldOn, in: ...Date(), displayedComponents: .date)
                        .font(Typography.emphasis)
                        .tint(Palette.brand.color)
                        .accessibilityIdentifier("saleEdit.soldOn")
                    PriceField("Fees", minorUnits: $model.feesCents, hint: model.feesHint)
                        .accessibilityIdentifier("saleEdit.fees")
                    PriceField(
                        "Label cost",
                        minorUnits: $model.labelCostCents,
                        hint: "What you paid to ship it, outside the payout.",
                    )
                    .accessibilityIdentifier("saleEdit.labelCost")
                    shop
                    if let problem = model.problem {
                        Text(problem)
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.danger)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("saleEdit.problem")
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.background)
            .navigationTitle("Edit sale")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(model.isSaving)
                        .accessibilityIdentifier("saleEdit.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(!model.canSave)
                        .accessibilityIdentifier("saleEdit.save")
                }
            }
            // A sale on a paid statement: the server's sentence, and the typed word before it
            // saves. The word goes with the Save that follows (`TypedRemoval`).
            .removalConfirmation($model.asking) { _ in save() }
        }
        .interactiveDismissDisabled(model.isSaving || model.figures != nil)
    }

    private var note: String {
        let only = "This changes the sale in Listora only. Nothing changes on a shop, and each change is kept in "
            + "the sale's history."
        return model.canChangeShop
            ? only
            : "\(only) \(model.shopName) reported this sale, so change a figure only where \(model.shopName)'s "
            + "own page shows something else."
    }

    /// What each item sold for: one field for a single item, one each by name for a bundle.
    private var prices: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            ForEach(model.sale.items, id: \.itemId) { item in
                PriceField(
                    model.sale.items
                        .count == 1 ? "Sold for" : "Sold for: \(item.title ?? item.clientCode ?? "an item")",
                    minorUnits: Binding(
                        get: { model.prices[item.itemId] },
                        set: { model.prices[item.itemId] = $0 },
                    ),
                )
                .accessibilityIdentifier("saleEdit.price.\(item.sku)")
            }
        }
    }

    /// Where it sold: a choice on a sale she marked sold herself, a fact on one read from a shop.
    @ViewBuilder
    private var shop: some View {
        if model.canChangeShop {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                Picker("Where it sold", selection: $model.marketplace) {
                    ForEach(KnownMarketplace.allCases, id: \.self) { marketplace in
                        Text(marketplace.name).tag(Optional(marketplace))
                    }
                }
                .font(Typography.emphasis)
                .tint(Palette.brand.color)
                .accessibilityIdentifier("saleEdit.shop")
                Text("Changes the sale's record only. Your listings stay exactly as they are.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            Text("Where it sold: \(model.shopName). Listora read this sale from \(model.shopName), so this stays.")
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("saleEdit.shopFixed")
        }
    }

    private func save() {
        Task {
            if let saved = await model.save() {
                Haptics.play(.success)
                onSaved(saved)
                dismiss()
            }
        }
    }
}

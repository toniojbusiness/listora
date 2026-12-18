import DesignSystem
import SwiftUI

/// "Edit haul", from Edit on a saved item that is part of one: the haul's total, how many items
/// it had, and the day and the place it was bought. Save is the haul's own; under the fields the
/// sheet says what it does to the haul's items, and that nothing changes on a shop.
struct HaulEditView: View {
    @Bindable var model: HaulEditModel
    /// Runs when the sheet closes: true once the haul was saved.
    let onFinished: @MainActor (Bool) -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    if let failure = model.failure {
                        Banner("Not saved", message: failure, tone: .failed, identifier: "haulEdit.failure")
                    }
                    PriceField("Total", minorUnits: $model.totalCents, hint: "What the whole haul cost.")
                        .accessibilityIdentifier("haulEdit.total")
                    ListoraTextField(
                        "Items in the haul",
                        hint: model.eachText ?? "How many items you bought for that total.",
                        error: model.hasChanges ? model.problem : nil,
                    ) {
                        TextField("Items in the haul", text: $model.countText)
                            .keyboardType(.numberPad)
                            .accessibilityIdentifier("haulEdit.count")
                    }
                    boughtOn
                    ListoraTextField(
                        "Bought at",
                        text: $model.purchaseSource,
                        hint: "The store or the place, if you like.",
                    )
                    .accessibilityIdentifier("haulEdit.boughtAt")
                    Text(model.consequence)
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("haulEdit.consequence")
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.background)
            .navigationTitle("Edit haul")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { onFinished(false) }
                        .disabled(model.isSaving)
                        .accessibilityIdentifier("haulEdit.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            if await model.save() != nil {
                                Haptics.play(.success)
                                onFinished(true)
                            }
                        }
                    }
                    .disabled(!model.canSave)
                    .accessibilityIdentifier("haulEdit.save")
                }
            }
        }
        .interactiveDismissDisabled(model.isSaving || model.hasChanges)
    }

    /// The day it was bought: a day to pick once there is one, and a way to have none.
    @ViewBuilder
    private var boughtOn: some View {
        if let day = model.purchaseDate {
            HStack(spacing: Spacing.sm) {
                DatePicker(
                    "Bought on",
                    selection: Binding(get: { day }, set: { model.purchaseDate = $0 }),
                    in: ...Date(),
                    displayedComponents: .date,
                )
                .font(Typography.emphasis)
                .tint(Palette.brand.color)
                .accessibilityIdentifier("haulEdit.boughtOn")
                Button("No day") { model.purchaseDate = nil }
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .accessibilityIdentifier("haulEdit.boughtOn.clear")
            }
        } else {
            Button("Add the day you bought it", systemImage: "calendar") { model.purchaseDate = Date() }
                .buttonStyle(.listora(.secondary, size: .compact))
                .accessibilityIdentifier("haulEdit.boughtOn.add")
        }
    }
}

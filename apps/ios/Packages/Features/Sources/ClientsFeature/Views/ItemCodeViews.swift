import DesignSystem
import SwiftUI

/// One item's code field: the code as typed, how it will be stored or what is wrong with it
/// under the field, the warning when another item already has it, Save, and, for an item still
/// without a code, taking the client's next one.
struct ItemCodeField: View {
    @Bindable var model: ItemCodeModel
    /// What a saved code means for the screen around the field.
    var onSaved: @MainActor () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            ListoraTextField("Code", hint: model.hint, error: model.error) {
                TextField(
                    "Code",
                    text: $model.text,
                    prompt: Text(model.client.nextCode).foregroundStyle(Palette.textSecondary),
                )
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .onSubmit(save)
                .accessibilityIdentifier("clients.code.field.\(model.id)")
            }
            if let clash = model.clash {
                Banner("That code is taken", message: clash, tone: .actionNeeded, identifier: "clients.code.clash")
            }
            AdaptiveStack {
                Button("Save code", action: save)
                    .buttonStyle(.listora(.primary, size: .compact))
                    .disabled(!model.canSave)
                    .accessibilityIdentifier("clients.code.save.\(model.id)")
                if model.canTakeNext {
                    Button("Use next code") {
                        Task {
                            if await model.takeNext() {
                                onSaved()
                            }
                        }
                    }
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .accessibilityIdentifier("clients.code.next.\(model.id)")
                }
            }
            .loading(model.isSaving)
        }
    }

    private func save() {
        Task {
            if await model.save() {
                onSaved()
            }
        }
    }
}

/// The codes of the items just moved to a client, when the seller chose to type the codes
/// already written down: a field per item, and the next codes for whatever is left.
struct ItemCodesView: View {
    let model: ItemCodesModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    Text(
                        "Type the code you wrote down for each item, or give the rest "
                            + "\(model.client.reference.label)'s next codes.",
                    )
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    if let failure = model.failure {
                        Banner("Couldn't give the next codes", message: failure, tone: .failed)
                    }
                    ForEach(model.entries) { entry in
                        VStack(alignment: .leading, spacing: Spacing.sm) {
                            HStack(spacing: Spacing.sm) {
                                ItemThumbnail(item: entry.item)
                                VStack(alignment: .leading, spacing: Spacing.xxs) {
                                    ItemCodeTag(item: entry.item)
                                    Text(entry.item.displayTitle)
                                        .font(Typography.headline)
                                        .foregroundStyle(Palette.textPrimary)
                                }
                            }
                            ItemCodeField(model: entry)
                        }
                        .cardStyle(.flat)
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .navigationTitle("Codes for \(model.client.reference.label)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("clients.codes.done")
                }
            }
            .bottomActionBar {
                if !model.waiting.isEmpty {
                    Button(model.waiting.count == 1 ? "Give it the next code" : "Give the rest the next codes") {
                        Task { await model.giveNextCodes() }
                    }
                    .buttonStyle(.listoraSecondary)
                    .loading(model.isAssigning)
                    .accessibilityIdentifier("clients.codes.next")
                }
            }
        }
    }
}

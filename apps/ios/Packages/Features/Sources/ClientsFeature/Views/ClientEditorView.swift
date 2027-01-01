import DesignSystem
import SwiftUI

/// Adding or editing a client: name, code letters (suggested from the name, with a warning when
/// another client has them), color, updates, contact, and how they are paid. A client with no
/// items can be deleted here.
struct ClientEditorView: View {
    @Bindable var model: ClientEditorModel
    @State private var deletion: RemovalConfirmation?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    if let failure = model.failure {
                        Banner("Couldn't save", message: failure, tone: .failed, identifier: "clients.editor.failure")
                    }
                    identity
                    color
                    updates
                    contact
                    payout
                    if !model.isNew {
                        delete
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.background)
            .navigationTitle(model.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("clients.editor.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            if await model.save() {
                                dismiss()
                            }
                        }
                    }
                    .disabled(!model.canSave)
                    .accessibilityIdentifier("clients.editor.save")
                }
            }
            .interactiveDismissDisabled(model.isSaving || model.isDeleting)
            // The letters follow the name once the seller pauses, until they type their own.
            .task(id: model.name) {
                try? await Task.sleep(for: .milliseconds(400))
                guard !Task.isCancelled else { return }
                await model.suggestLetters()
            }
        }
    }

    private var identity: some View {
        VStack(alignment: .leading, spacing: Spacing.md) {
            ListoraTextField("Name", text: $model.name, prompt: "First and last name", error: model.nameError)
                .textContentType(.name)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
            ListoraTextField("Code letters", hint: model.lettersHint, error: model.lettersError) {
                TextField(
                    "Code letters",
                    text: Binding(get: { model.letters }, set: { model.typeLetters($0) }),
                    prompt: Text("JR").foregroundStyle(Palette.textSecondary),
                )
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
            }
            if let clash = model.lettersClash {
                Banner(
                    "Those letters are taken",
                    message: clash,
                    tone: .actionNeeded,
                    identifier: "clients.editor.lettersClash",
                )
            }
            if let editing = model.editing {
                ListoraTextField("Next code", hint: model.nextCodeHint, error: model.nextCodeError) {
                    TextField(
                        "Next code",
                        text: $model.nextCode,
                        prompt: Text(editing.nextCode).foregroundStyle(Palette.textSecondary),
                    )
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("clients.editor.nextCode")
                }
            }
        }
    }

    private var color: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Color", subtitle: "Marks this client's items everywhere. You can change it any time.")
            // Two even rows of five where they fit (an iPhone's width, an iPad's sheet); the
            // shades wrap as they come where five do not fit, at the largest text sizes. A row
            // of nine with one shade left over on its own read as a mistake.
            ViewThatFits(in: .horizontal) {
                Grid(alignment: .top, horizontalSpacing: Spacing.xs, verticalSpacing: Spacing.xs) {
                    ForEach(Self.colorRows, id: \.first) { row in
                        GridRow {
                            ForEach(row) { shade in swatch(shade) }
                        }
                    }
                }
                FlowLayout {
                    ForEach(ClientColor.allCases) { shade in swatch(shade) }
                }
            }
        }
    }

    /// The shades in rows of five.
    private static let colorRows: [[ClientColor]] = stride(from: 0, to: ClientColor.allCases.count, by: 5)
        .map { Array(ClientColor.allCases[$0 ..< min($0 + 5, ClientColor.allCases.count)]) }

    private func swatch(_ shade: ClientColor) -> some View {
        ClientColorSwatch(shade, isSelected: model.color == shade) {
            model.color = shade
        }
        .accessibilityIdentifier("clients.editor.color.\(shade.rawValue)")
    }

    private var updates: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Updates", subtitle: "When they want to hear how their items are doing.")
            FlowLayout {
                ForEach(ClientUpdateCadence.choices, id: \.self) { choice in
                    ChoiceChip(choice.title, isSelected: model.updateCadence == choice) {
                        model.updateCadence = choice
                    }
                }
            }
        }
    }

    private var contact: some View {
        VStack(alignment: .leading, spacing: Spacing.md) {
            ListoraTextField("Phone", text: $model.phone, prompt: "Optional", error: model.phoneError)
                .textContentType(.telephoneNumber)
                .keyboardType(.phonePad)
            ListoraTextField("Email", text: $model.email, prompt: "Optional", error: model.emailError)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        }
    }

    private var payout: some View {
        VStack(alignment: .leading, spacing: Spacing.md) {
            ListoraTextField(
                "Paid by",
                text: $model.payoutLabel,
                prompt: "Venmo, Zelle, Cash",
                error: model.payoutError,
            )
            .autocorrectionDisabled()
            ListoraTextField(
                "Their name there",
                text: $model.payoutHandle,
                prompt: "Optional",
                hint: "A note for you, since you pay by hand. Never an account or card number.",
            )
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
    }

    private var delete: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Delete")
            if let reason = model.deleteBlockedReason {
                Text(reason)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
            } else {
                Text("Their number is never given to another client.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                Button("Delete client") {
                    deletion = ClientRemovals.deleteClient(model.title)
                }
                .buttonStyle(.listora(.destructiveText, size: .compact))
                .loading(model.isDeleting)
                .accessibilityIdentifier("clients.editor.delete")
                .removalConfirmation($deletion) { _ in
                    Task {
                        if await model.delete() {
                            dismiss()
                        }
                    }
                }
            }
        }
    }
}

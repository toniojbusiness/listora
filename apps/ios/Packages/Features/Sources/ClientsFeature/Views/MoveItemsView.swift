import DesignSystem
import SwiftUI

/// Where items go: one of the clients, or the seller's own. To a client, the seller also says
/// how the items get their codes: the client's next ones, or the ones already written down,
/// typed afterwards.
struct MoveItemsView: View {
    @Bindable var model: ItemMoveModel
    let onMoved: @MainActor (ItemMoveOutcome) -> Void
    /// The question before a move that takes codes away.
    @State private var takingCodes: RemovalConfirmation?
    @Environment(\.dismiss) private var dismiss

    private var title: String {
        model.items.count == 1 ? "Move 1 item" : "Move \(model.items.count) items"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    if let failure = model.failure {
                        Banner("Couldn't move everything", message: failure, tone: .failed)
                    }
                    destinations
                    if model.destinationClient != nil {
                        codes
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .bottomActionBar {
                Button("Move") {
                    let codes = model.codesLost
                    if codes.isEmpty {
                        move()
                    } else {
                        takingCodes = ClientRemovals.moveTakingCodes(
                            codes,
                            to: model.destinationClient?.reference.label ?? "My own",
                        )
                    }
                }
                .buttonStyle(.listoraPrimary)
                .disabled(!model.canMove)
                .loading(model.isMoving)
                .accessibilityIdentifier("clients.move.confirm")
            }
            .interactiveDismissDisabled(model.isMoving)
            .removalConfirmation($takingCodes) { _ in move() }
        }
    }

    private func move() {
        Task {
            if let outcome = await model.move() {
                onMoved(outcome)
                dismiss()
            }
        }
    }

    private var destinations: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Move to")
            ForEach(model.clients) { client in
                destinationRow(.client(client.id), identifier: "client-\(client.number)") {
                    ListRow(client.reference.label, subtitle: client.name) {
                        ClientMark(client.color, letters: client.codeLetters, size: .row)
                    } trailing: {
                        checkmark(.client(client.id))
                    }
                }
            }
            if model.offersOwn {
                destinationRow(.own, identifier: "own") {
                    ListRow("My own", subtitle: "Your own items: no code, no split") {
                        ClientMark(nil, systemImage: "person", size: .row)
                    } trailing: {
                        checkmark(.own)
                    }
                }
            }
            if model.clients.isEmpty {
                Text("Add a client first to move items to them.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
            }
        }
    }

    private func destinationRow(
        _ destination: ItemDestination,
        identifier: String,
        @ViewBuilder label: () -> some View,
    ) -> some View {
        Button {
            model.destination = destination
        } label: {
            label()
        }
        .buttonStyle(.plain)
        .cardStyle(.flat, padding: Spacing.sm)
        .accessibilityAddTraits(model.destination == destination ? .isSelected : [])
        .accessibilityIdentifier("clients.move.\(identifier)")
    }

    @ViewBuilder
    private func checkmark(_ destination: ItemDestination) -> some View {
        if model.destination == destination {
            Image(systemName: "checkmark.circle.fill")
                .font(Typography.title3)
                .foregroundStyle(Palette.brand)
        }
    }

    private var codes: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Codes")
            FlowLayout {
                ChoiceChip(
                    model.nextCodesText.map { "Next codes: \($0)" } ?? "Next codes",
                    isSelected: model.givesNextCodes,
                ) {
                    model.givesNextCodes = true
                }
                .accessibilityIdentifier("clients.move.codes.next")
                ChoiceChip("I'll type the codes I wrote down", isSelected: !model.givesNextCodes) {
                    model.givesNextCodes = false
                }
                .accessibilityIdentifier("clients.move.codes.typed")
            }
            Text(
                model.givesNextCodes
                    ? "Each item takes the next code, in the order shown."
                    : "The items move without a code. You type each one next.",
            )
            .font(Typography.footnote)
            .foregroundStyle(Palette.textSecondary)
        }
    }
}

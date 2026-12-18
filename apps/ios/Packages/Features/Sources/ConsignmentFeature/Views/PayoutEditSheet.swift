import DesignSystem
import SwiftUI

/// Edit on a paid statement's payout: the day the seller paid the client and the note, corrected
/// without undoing the payout. The amount is shown and cannot be changed here; Save stays off
/// until the day or the note differs.
struct PayoutEditSheet: View {
    let model: StatementModel
    let payout: StatementPayout
    let onSaved: @MainActor () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date
    @State private var note: String
    @State private var failure: String?

    init(model: StatementModel, payout: StatementPayout, onSaved: @escaping @MainActor () -> Void) {
        self.model = model
        self.payout = payout
        self.onSaved = onSaved
        _day = State(initialValue: DayText.date(payout.paidOn, calendar: model.calendar) ?? Date())
        _note = State(initialValue: payout.note ?? "")
    }

    private var hasChanges: Bool {
        model.dayText(day) != payout.paidOn
            || note.trimmingCharacters(in: .whitespacesAndNewlines) != (payout.note ?? "")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        AmountRow(
                            label: "Paid",
                            amount: ConsignmentFormatting.money(payout.amount),
                            weight: .total,
                            note: payout.method?.text,
                            identifier: "payoutEdit.amount",
                        )
                        Text("The amount stays as you paid it. To change it, undo the payout and mark it paid again.")
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .cardStyle()
                    DatePicker("Paid on", selection: $day, in: ...Date(), displayedComponents: .date)
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.textPrimary)
                        .tint(Palette.brand.color)
                        .accessibilityIdentifier("payoutEdit.day")
                    ListoraTextField("Note (optional)", text: $note, prompt: "For your own records")
                        .accessibilityIdentifier("payoutEdit.note")
                    if let failure {
                        Banner("Not saved", message: failure, tone: .failed, identifier: "payoutEdit.failure")
                    }
                }
                .padding(Spacing.md)
            }
            .background(Palette.background)
            .navigationTitle("Edit payout")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(model.isSaving)
                        .accessibilityIdentifier("payoutEdit.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            failure = await model.correctPayout(paidOn: model.dayText(day), note: note)
                            if failure == nil {
                                onSaved()
                                dismiss()
                            }
                        }
                    }
                    .disabled(!hasChanges || model.isSaving)
                    .accessibilityIdentifier("payoutEdit.save")
                }
            }
        }
        .interactiveDismissDisabled(model.isSaving)
    }
}

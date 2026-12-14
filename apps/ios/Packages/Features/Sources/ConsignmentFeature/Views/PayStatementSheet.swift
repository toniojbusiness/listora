import DesignSystem
import SwiftUI

/// "Mark paid": the amount, the day the seller paid the client (today to start with, never
/// later), and an optional note. The amount is the statement's total as shown; if the statement
/// changed meanwhile the server refuses, the sheet says so, and the new total shows.
struct PayStatementSheet: View {
    let model: StatementModel
    let statement: ClientStatement
    /// How the client is paid ("Venmo @jane"), when known.
    let payoutMethod: String?
    let onPaid: @MainActor () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var day = Date()
    @State private var note = ""
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        AmountRow(
                            label: "Pay \(statement.client.label)",
                            amount: ConsignmentFormatting.money(statement.totals.clientTotal),
                            weight: .total,
                            note: payoutMethod,
                            amountColor: Palette.brand,
                            identifier: "pay.amount",
                        )
                        Text("Listora moves no money. Pay \(statement.client.name) yourself, then mark it here.")
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .cardStyle()
                    DatePicker("Paid on", selection: $day, in: ...Date(), displayedComponents: .date)
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.textPrimary)
                        .tint(Palette.brand.color)
                        .accessibilityIdentifier("pay.day")
                    ListoraTextField(
                        "Note (optional)",
                        text: $note,
                        prompt: "For your own records",
                    )
                    .accessibilityIdentifier("pay.note")
                    if let failure {
                        Banner("Not marked paid", message: failure, tone: .failed, identifier: "pay.failure")
                    }
                }
                .padding(Spacing.md)
            }
            .background(Palette.background)
            .bottomActionBar {
                Button("Mark paid", systemImage: "checkmark") {
                    Task { await pay() }
                }
                .buttonStyle(.listoraPrimary)
                .loading(model.isSaving)
                .disabled(model.isSaving || !model.canPay)
                .accessibilityIdentifier("pay.confirm")
            }
            .navigationTitle("Mark paid")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func pay() async {
        failure = await model.pay(paidOn: model.dayText(day), note: note)
        if failure == nil {
            onPaid()
        }
    }
}

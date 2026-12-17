import DesignSystem
import SwiftUI

/// The payout a marketplace showed for an order, typed by the seller while Listora has only an
/// estimate of the fees. It is the whole order's payout, after the site's fees, and it becomes
/// the sale's own fees, so the split is final and the statement can be marked paid.
struct SitePayoutSheet: View {
    let marketplaceName: String
    /// The payout typed before, to change.
    let current: Money?
    /// Saves the payout, in cents; answers why it was refused, in the server's words, or nil.
    let save: @MainActor (Int64) async -> String?
    /// Forgets the payout typed before; nil when there is none to forget.
    var clear: (@MainActor () async -> String?)?
    @Environment(\.dismiss) private var dismiss
    @State private var cents: Int?
    @State private var isSaving = false
    @State private var failure: String?
    @State private var clearing: RemovalConfirmation?

    init(
        marketplaceName: String,
        current: Money?,
        clear: (@MainActor () async -> String?)? = nil,
        save: @escaping @MainActor (Int64) async -> String?,
    ) {
        self.marketplaceName = marketplaceName
        self.current = current
        self.clear = clear
        self.save = save
        _cents = State(initialValue: current.map { Int($0.amountCents) })
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    PriceField(
                        "Payout \(marketplaceName) showed",
                        minorUnits: $cents,
                        hint: "What \(marketplaceName) paid you for the whole order, after its fees. "
                            + "It is on the order in \(marketplaceName). Listora then uses it as the "
                            + "sale's fees everywhere.",
                    )
                    if let failure {
                        Banner("Not saved", message: failure, tone: .failed, identifier: "sitePayout.failure")
                    }
                    if let clear, current != nil {
                        Button("Go back to the estimate") {
                            clearing = MoneyRemovals.clearSitePayout(shop: marketplaceName)
                        }
                        .buttonStyle(.listora(.destructiveText, size: .compact))
                        .disabled(isSaving)
                        .accessibilityIdentifier("sitePayout.clear")
                        .removalConfirmation($clearing) { _ in
                            Task { await run(clear) }
                        }
                    }
                }
                .padding(Spacing.md)
            }
            .background(Palette.background)
            .bottomActionBar {
                Button("Save payout", systemImage: "checkmark") {
                    guard let cents else { return }
                    Task { await run { await save(Int64(cents)) } }
                }
                .buttonStyle(.listoraPrimary)
                .loading(isSaving)
                .disabled(cents == nil || isSaving)
                .accessibilityIdentifier("sitePayout.save")
            }
            .navigationTitle("Site's payout")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func run(_ change: @MainActor () async -> String?) async {
        isSaving = true
        failure = await change()
        isSaving = false
        if failure == nil {
            dismiss()
        }
    }
}

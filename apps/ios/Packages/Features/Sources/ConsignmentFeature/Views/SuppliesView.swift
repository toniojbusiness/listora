import Core
import DesignSystem
import SwiftUI

/// The month's supplies in short: what was spent, on how many days, and how often the seller
/// restocks.
struct SuppliesSummary: View {
    let supplies: SuppliesLog
    /// The year the days are shown without.
    let year: Int

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            AmountRow(
                label: "Spent on supplies",
                amount: ConsignmentFormatting.money(supplies.total),
                weight: .total,
                note: restocks,
                identifier: "supplies.total",
            )
            if let pace {
                Text(pace)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("supplies.pace")
            }
        }
    }

    private var restocks: String {
        switch supplies.restockDays {
        case 0: "No restock this month"
        case 1: "1 restock"
        default: "\(supplies.restockDays) restocks"
        }
    }

    /// "Last restocked Nov 12. You restock about every 14 days."
    private var pace: String? {
        guard let last = supplies.lastRestockedOn else { return nil }
        let lastText = "Last restocked \(DayText.short(last, year: year))."
        guard let gap = supplies.averageDaysBetweenRestocks else { return lastText }
        return gap == 1
            ? "\(lastText) You restock about every day."
            : "\(lastText) You restock about every \(gap) days."
    }
}

/// The supplies log of the Money screen's month: each purchase with its day and what was bought,
/// oldest first; Add for a new one, swipe to remove one recorded by mistake. A purchase is an
/// expense under the log's category, so it also shows in Reports' expenses.
struct SuppliesView: View {
    let model: MoneyModel
    @State private var adding = false
    @State private var failure: String?
    /// The purchase she swiped Delete on, until she confirms.
    @State private var deleting: Expense?

    var body: some View {
        List {
            if let failure {
                Banner(
                    "Couldn't update",
                    message: failure,
                    tone: .failed,
                    onDismiss: { self.failure = nil },
                    identifier: "supplies.failure",
                )
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            if let copy = model.savedCopy {
                // The log can be read with no connection; a purchase is added once it is back.
                Text("\(copy.lastUpdated()). \(NeedsInternet.message(for: "Adding supplies"))")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .accessibilityIdentifier("supplies.savedCopy")
            }
            if let supplies = model.supplies {
                SuppliesSummary(supplies: supplies, year: model.month.year)
                    .cardStyle()
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                if supplies.entries.isEmpty {
                    Text("No supplies bought in \(model.month.title) yet. Add what you buy "
                        + "(mailers, tape, labels) to see how often you restock.")
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .accessibilityIdentifier("supplies.empty")
                }
                ForEach(supplies.entries, id: \.id) { entry in
                    SupplyRow(entry: entry, year: model.month.year)
                        .listRowBackground(Palette.background.color)
                        .swipeActions {
                            // No destructive role: the row stays until she has confirmed.
                            Button("Delete", systemImage: "trash") { deleting = entry }
                                .tint(Palette.danger.color)
                        }
                }
            } else {
                SkeletonBlock(height: 120, cornerRadius: Radius.large)
                    .listRowBackground(Color.clear)
                    .accessibilityLabel("Loading supplies")
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        // As wide as the app's other pages, where an iPad's list would run edge to edge.
        .frame(maxWidth: Layout.readableWidth)
        .frame(maxWidth: .infinity)
        .background(Palette.background)
        .navigationTitle("Supplies, \(model.month.title)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    adding = true
                } label: {
                    Label("Add supplies", systemImage: "plus")
                }
                .disabled(model.supplies == nil || model.savedCopy != nil)
                .accessibilityIdentifier("supplies.add")
            }
        }
        .sheet(isPresented: $adding) {
            AddSupplySheet(model: model)
        }
        .removalConfirmation(for: $deleting) { entry in
            MoneyRemovals.deleteSupply(entry.description ?? entry.category)
        } perform: { entry, _ in
            Task { failure = await model.deleteSupply(id: entry.id) }
        }
        .refreshable { await model.load() }
    }
}

private struct SupplyRow: View {
    let entry: Expense
    let year: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(entry.description ?? entry.category)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                Text(DayText.short(entry.incurredOn, year: year))
                    .font(Typography.metadata)
                    .foregroundStyle(Palette.textSecondary)
            }
            Spacer(minLength: Spacing.sm)
            Text(entry.amount.map(ConsignmentFormatting.money) ?? "")
                .font(Typography.emphasis)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize()
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("supplies.row")
    }
}

/// A supplies purchase: the day (within the month shown, never after today), what was bought,
/// and what it cost.
struct AddSupplySheet: View {
    let model: MoneyModel
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date
    @State private var what = ""
    @State private var amountCents: Int?
    @State private var failure: String?
    /// One key per sheet, so a retry after a lost answer records the purchase once.
    @State private var idempotencyKey = UUID().uuidString.lowercased()
    private let days: ClosedRange<Date>

    init(model: MoneyModel) {
        self.model = model
        let days = SupplyDays.range(of: model.month, today: model.today, calendar: model.calendar)
        self.days = days
        _day = State(initialValue: days.upperBound)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    DatePicker("Bought on", selection: $day, in: days, displayedComponents: .date)
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.textPrimary)
                        .tint(Palette.brand.color)
                        .accessibilityIdentifier("supply.day")
                    ListoraTextField(
                        "What you bought",
                        text: $what,
                        prompt: "Poly mailers, tape, labels",
                    )
                    .accessibilityIdentifier("supply.what")
                    PriceField("Amount", minorUnits: $amountCents)
                    if let failure {
                        Banner("Not saved", message: failure, tone: .failed, identifier: "supply.failure")
                    }
                }
                .padding(Spacing.md)
            }
            .background(Palette.background)
            .bottomActionBar {
                Button("Add supplies", systemImage: "plus") {
                    Task { await save() }
                }
                .buttonStyle(.listoraPrimary)
                .loading(model.isSavingSupply)
                .disabled((amountCents ?? 0) <= 0 || model.isSavingSupply)
                .accessibilityIdentifier("supply.save")
            }
            .navigationTitle("Add supplies")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func save() async {
        guard let amountCents, amountCents > 0 else { return }
        let description = what.trimmingCharacters(in: .whitespacesAndNewlines)
        failure = await model.addSupply(
            SupplyPurchase(
                day: DayText.day(of: day, calendar: model.calendar),
                description: description.isEmpty ? nil : description,
                amountCents: Int64(amountCents),
            ),
            idempotencyKey: idempotencyKey,
        )
        if failure == nil {
            dismiss()
        }
    }
}

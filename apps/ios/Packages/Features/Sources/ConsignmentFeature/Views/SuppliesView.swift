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
/// oldest first; Add for a new one, tap one to change it, swipe to remove one recorded by
/// mistake. A purchase is an expense under the log's category, so it also shows in Reports'
/// expenses.
struct SuppliesView: View {
    let model: MoneyModel
    @State private var adding = false
    @State private var failure: String?
    /// The purchase she swiped Delete on, until she confirms.
    @State private var deleting: Expense?
    /// The purchase she tapped, open to change.
    @State private var editing: EditedSupply?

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
                    // A tap opens it to change; with no connection it is only read.
                    Button { editing = EditedSupply(entry: entry) } label: {
                        // The whole row, the gap between its words and its amount too; "Edit"
                        // says it opens (not while only the saved copy shows).
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.md) {
                            SupplyRow(entry: entry, year: model.month.year)
                            if model.savedCopy == nil {
                                Text("Edit")
                                    .font(Typography.subheadline)
                                    .foregroundStyle(Palette.brand.color)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(model.savedCopy != nil)
                    .accessibilityHint("Opens it to change")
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
        .sheet(item: $editing) { edited in
            AddSupplySheet(model: model, editing: edited.entry)
        }
        .removalConfirmation(for: $deleting) { entry in
            MoneyRemovals.deleteSupply(entry.description ?? entry.category)
        } perform: { entry, _ in
            Task { failure = await model.deleteSupply(id: entry.id) }
        }
        .refreshable { await model.load() }
    }
}

/// A purchase open in the sheet.
private struct EditedSupply: Identifiable {
    let entry: Expense

    var id: String {
        entry.id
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

/// A supplies purchase, new or one she opened to change: the day (within the month shown, never
/// after today), what was bought, and what it cost. Changing one changes Listora's records
/// only, and says so.
struct AddSupplySheet: View {
    let model: MoneyModel
    /// The purchase being changed; nil for a new one.
    let editing: Expense?
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date
    @State private var what = ""
    @State private var amountCents: Int?
    @State private var failure: String?
    /// One key per sheet, so a retry after a lost answer records the purchase once.
    @State private var idempotencyKey = UUID().uuidString.lowercased()
    private let days: ClosedRange<Date>

    init(model: MoneyModel, editing: Expense? = nil) {
        self.model = model
        self.editing = editing
        let days = SupplyDays.range(of: model.month, today: model.today, calendar: model.calendar)
        self.days = days
        let bought = editing.flatMap { DayText.date($0.incurredOn, calendar: model.calendar) }
        _day = State(initialValue: bought.map { min(max($0, days.lowerBound), days.upperBound) } ?? days.upperBound)
        _what = State(initialValue: editing?.description ?? "")
        _amountCents = State(initialValue: editing?.amount.map { Int($0.amountCents) })
    }

    /// What the sheet holds, once it is a purchase with an amount.
    private var purchase: SupplyPurchase? {
        guard let amountCents, amountCents > 0 else { return nil }
        let description = what.trimmingCharacters(in: .whitespacesAndNewlines)
        return SupplyPurchase(
            day: DayText.day(of: day, calendar: model.calendar),
            description: description.isEmpty ? nil : description,
            amountCents: Int64(amountCents),
        )
    }

    /// Whether Save has something to send: a purchase, and for one being changed, a change.
    private var canSave: Bool {
        guard let purchase else { return false }
        guard let editing else { return true }
        return purchase != SupplyPurchase(
            day: editing.incurredOn,
            description: editing.description.flatMap { $0.isEmpty ? nil : $0 },
            amountCents: editing.amount?.amountCents ?? 0,
        )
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
                    if editing != nil {
                        Text("Saving changes this purchase in your Listora records and your take-home. "
                            + "Nothing changes on a shop.")
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("supply.editNote")
                    }
                    if let failure {
                        Banner("Not saved", message: failure, tone: .failed, identifier: "supply.failure")
                    }
                }
                .padding(Spacing.md)
            }
            .background(Palette.background)
            .bottomActionBar {
                Button(
                    editing == nil ? "Add supplies" : "Save changes",
                    systemImage: editing == nil ? "plus" : "checkmark",
                ) {
                    Task { await save() }
                }
                .buttonStyle(.listoraPrimary)
                .loading(model.isSavingSupply)
                .disabled(!canSave || model.isSavingSupply)
                .accessibilityIdentifier("supply.save")
            }
            .navigationTitle(editing == nil ? "Add supplies" : "Edit supplies")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        // The whole form on screen: at half height an iPad's sheet cut the amount off.
        .presentationDetents([.large])
    }

    private func save() async {
        guard canSave, let purchase else { return }
        if let editing {
            failure = await model.changeSupply(id: editing.id, to: purchase)
        } else {
            failure = await model.addSupply(purchase, idempotencyKey: idempotencyKey)
        }
        if failure == nil {
            dismiss()
        }
    }
}

import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// The year's expenses, ruled, oldest first (docs/features/expenses.md): each with its day,
/// what it was for, and its miles or amount; tap one to change it, swipe to delete, Add for a
/// new one. A change is shown only once the server recorded it; a failure says why, and nothing
/// changed.
struct ExpensesView: View {
    let model: ReportsModel
    @State private var adding = false
    @State private var failure: String?
    /// The expense she swiped Delete on, until she confirms.
    @State private var deleting: Expense?
    /// The expense she tapped, open to change.
    @State private var editing: EditedExpense?

    private static let emptyHint = "Miles and trip spend from a thrift run's checkout show up here."

    var body: some View {
        List {
            if let failure = failure ?? model.expenseFailure {
                Banner(
                    "Couldn't update",
                    message: failure,
                    tone: .failed,
                    action: .init("Retry") {
                        self.failure = nil
                        Task { await model.loadExpenses() }
                    },
                )
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            if let copy = model.expensesSavedCopy {
                // The list can be read with no connection; a change waits until it is back.
                Text("\(copy.lastUpdated()). \(NeedsInternet.message(for: "Changing your expenses"))")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .accessibilityIdentifier("expenses.savedCopy")
            }
            if let expenses = model.expenses {
                if expenses.isEmpty {
                    Text("No expenses in \(String(model.year)) yet. \(Self.emptyHint)")
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .listRowBackground(Color.clear)
                        .accessibilityIdentifier("expenses.empty")
                }
                ForEach(expenses, id: \.id) { expense in
                    // A tap opens it to change; with no connection it is only read.
                    Button { editing = EditedExpense(expense: expense) } label: {
                        // The whole row, the gap between its words and its amount too; "Edit"
                        // says it opens (not while only the saved copy shows).
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.md) {
                            ExpenseRow(expense: expense)
                            if model.expensesSavedCopy == nil {
                                Text("Edit")
                                    .font(Typography.subheadline)
                                    .foregroundStyle(Palette.brand.color)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(model.expensesSavedCopy != nil)
                    .accessibilityHint("Opens it to change")
                    .listRowBackground(Palette.background.color)
                    .swipeActions {
                        if model.expensesSavedCopy == nil {
                            // No destructive role: the row stays until she has confirmed.
                            Button("Delete", systemImage: "trash") { deleting = expense }
                                .tint(Palette.danger.color)
                        }
                    }
                }
            } else if model.expenseFailure == nil {
                SkeletonBlock(height: 120, cornerRadius: Radius.large)
                    .listRowBackground(Color.clear)
                    .accessibilityLabel("Loading expenses")
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Palette.background)
        .navigationTitle("Expenses \(String(model.year))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    adding = true
                } label: {
                    Label("Add expense", systemImage: "plus")
                }
                .disabled(model.expensesSavedCopy != nil)
                .accessibilityIdentifier("expenses.add")
            }
        }
        .sheet(isPresented: $adding) {
            AddExpenseSheet(model: model)
        }
        .sheet(item: $editing) { edited in
            AddExpenseSheet(model: model, editing: edited.expense)
        }
        .removalConfirmation(for: $deleting) { expense in
            SaleRemovals.deleteExpense(expense.description ?? expense.category)
        } perform: { expense, _ in
            Task { failure = await model.deleteExpense(id: expense.id) }
        }
        .task { await model.loadExpenses() }
        .refreshable { await model.loadExpenses() }
    }
}

/// An expense open in the sheet.
private struct EditedExpense: Identifiable {
    let expense: Expense

    var id: String {
        expense.id
    }
}

private struct ExpenseRow: View {
    let expense: Expense

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(expense.category)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                Text([expense.incurredOn, expense.description].compactMap(\.self).joined(separator: " · "))
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
            }
            Spacer(minLength: Spacing.sm)
            Text(amount)
                .font(Typography.emphasis)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize()
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("expenses.row")
    }

    private var amount: String {
        if let miles = expense.miles {
            return miles == 1 ? "1 mi" : "\(miles) mi"
        }
        return expense.amount.map(SaleFormatting.money) ?? ""
    }
}

/// A new expense, or one she opened to change: miles driven or money spent, on a day of the year
/// shown, and what it was for. Changing one changes Listora's records only, and says so.
struct AddExpenseSheet: View {
    let model: ReportsModel
    @Environment(\.dismiss) private var dismiss
    @State private var form: ExpenseForm
    @State private var failure: String?
    /// One key per sheet, so a retry after a lost answer records the expense once.
    @State private var idempotencyKey = UUID().uuidString.lowercased()

    init(model: ReportsModel, editing: Expense? = nil) {
        self.model = model
        _form = State(
            initialValue: editing.map { ExpenseForm(editing: $0, calendar: model.calendar) }
                ?? ExpenseForm(year: model.year, calendar: model.calendar),
        )
    }

    private var isEditing: Bool {
        form.editing != nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    Picker("Kind", selection: $form.kind) {
                        ForEach(ExpenseForm.Kind.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("addExpense.kind")
                    DatePicker("Day", selection: $form.day, in: yearRange, displayedComponents: .date)
                        .font(Typography.subheadline)
                    fields
                    if isEditing {
                        Text(
                            "Saving changes this expense in your Listora records and reports. "
                                + "Nothing changes on a shop.",
                        )
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("addExpense.editNote")
                    }
                    if let failure {
                        Banner(
                            isEditing ? "Couldn't save the change" : "Couldn't add the expense",
                            message: "\(failure) \(isEditing ? "Nothing changed" : "Nothing was recorded"); try again.",
                            tone: .failed,
                        )
                    }
                }
                .padding(Spacing.md)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.background)
            .navigationTitle(isEditing ? "Edit expense" : "Add expense")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isSavingExpense)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isEditing ? "Save" : "Add") { Task { await save() } }
                        .disabled(form.save(calendar: model.calendar) == nil || model.isSavingExpense)
                        .accessibilityIdentifier("addExpense.save")
                }
            }
        }
        .interactiveDismissDisabled(model.isSavingExpense)
    }

    @ViewBuilder
    private var fields: some View {
        switch form.kind {
        case .miles:
            ListoraTextField("Miles driven", error: form.milesError) {
                TextField("Miles driven", text: $form.miles)
                    .keyboardType(.numberPad)
                    .accessibilityIdentifier("addExpense.miles")
            }
        case .spent:
            PriceField("Amount", minorUnits: $form.amountCents)
                .accessibilityIdentifier("addExpense.amount")
            ListoraTextField("What it was for") {
                TextField(
                    "What it was for",
                    text: $form.category,
                    prompt: Text("Parking, supplies, an entry fee").foregroundStyle(Palette.textSecondary),
                )
                .accessibilityIdentifier("addExpense.category")
            }
        }
        ListoraTextField("Note (optional)") {
            TextField("Note (optional)", text: $form.note)
                .accessibilityIdentifier("addExpense.note")
        }
    }

    private var yearRange: ClosedRange<Date> {
        let calendar = model.calendar
        let start = calendar.date(from: DateComponents(year: model.year, month: 1, day: 1)) ?? form.day
        let end = calendar.date(from: DateComponents(year: model.year, month: 12, day: 31)) ?? form.day
        return start ... end
    }

    private func save() async {
        guard let write = form.save(calendar: model.calendar) else { return }
        if let editing = form.editing {
            failure = await model.changeExpense(id: editing.id, to: write)
        } else {
            failure = await model.addExpense(write, idempotencyKey: idempotencyKey)
        }
        if failure == nil {
            dismiss()
        }
    }
}

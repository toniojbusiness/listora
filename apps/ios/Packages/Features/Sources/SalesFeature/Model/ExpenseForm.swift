import Foundation
import ListoraAPI

/// What the expense sheet holds (docs/features/expenses.md): a new expense, or one she opened to
/// change. Miles driven or money spent, on a day, and what it was for.
struct ExpenseForm: Equatable {
    enum Kind: String, CaseIterable, Identifiable {
        case miles = "Miles"
        case spent = "Money spent"

        var id: Self {
            self
        }
    }

    var kind: Kind = .miles
    var day: Date
    var category = ""
    var note = ""
    var miles = ""
    var amountCents: Int?
    /// The expense being changed; nil for a new one.
    let editing: Expense?

    /// A new expense in `year`: today when today is in it, otherwise its last day.
    init(year: Int, calendar: Calendar, today: Date = Date()) {
        editing = nil
        day = calendar.component(.year, from: today) == year
            ? today
            : calendar.date(from: DateComponents(year: year, month: 12, day: 31)) ?? today
    }

    /// The expense as it is, to change.
    init(editing expense: Expense, calendar: Calendar, today: Date = Date()) {
        editing = expense
        let parts = expense.incurredOn.split(separator: "-").compactMap { Int($0) }
        day = parts.count == 3
            ? calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) ?? today
            : today
        note = expense.description ?? ""
        if let driven = expense.miles {
            kind = .miles
            miles = String(driven)
        } else {
            kind = .spent
            category = expense.category
            amountCents = expense.amount.map { Int($0.amountCents) }
        }
    }

    var parsedMiles: Int? {
        Int(miles.trimmingCharacters(in: .whitespaces)).flatMap { (1 ... 2000).contains($0) ? $0 : nil }
    }

    var milesError: String? {
        miles.isEmpty || parsedMiles != nil ? nil : "Enter whole miles, 1 to 2,000"
    }

    /// What the form holds, once it is an expense Listora accepts.
    func write(calendar: Calendar) -> ExpenseWrite? {
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        let incurredOn = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let description = trimmedNote.isEmpty ? nil : String(trimmedNote.prefix(500))
        switch kind {
        case .miles:
            guard let parsedMiles else { return nil }
            return ExpenseWrite(
                incurredOn: incurredOn,
                category: "Mileage",
                description: description,
                miles: Int32(parsedMiles),
            )
        case .spent:
            let label = category.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let amountCents, amountCents > 0, !label.isEmpty else { return nil }
            return ExpenseWrite(
                incurredOn: incurredOn,
                category: String(label.prefix(100)),
                description: description,
                amount: .init(amountCents: Int64(amountCents), currency: .usd),
            )
        }
    }

    /// What Save sends: a whole new expense, or the expense being changed once something in it
    /// differs from what Listora has; nil while there is nothing to save.
    func save(calendar: Calendar) -> ExpenseWrite? {
        guard let write = write(calendar: calendar) else { return nil }
        guard let editing else { return write }
        let saved = ExpenseWrite(
            incurredOn: editing.incurredOn,
            category: editing.category,
            description: editing.description.flatMap { $0.isEmpty ? nil : $0 },
            amount: editing.amount,
            miles: editing.miles,
        )
        return write == saved ? nil : write
    }
}

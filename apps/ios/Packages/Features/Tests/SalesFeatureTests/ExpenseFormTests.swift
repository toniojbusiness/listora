import Foundation
import ListoraAPI
import Testing
@testable import SalesFeature

/// The expense sheet's form (docs/features/expenses.md): a new expense, and one opened to change.
struct ExpenseFormTests {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York") ?? .gmt
        return calendar
    }()

    private func day(_ year: Int, _ month: Int, _ day: Int) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) ?? .distantPast
    }

    private let parking = Expense(
        id: "e7",
        incurredOn: "2026-03-14",
        category: "Parking",
        description: "Flea market lot",
        amount: .init(amountCents: 350, currency: .usd),
        createdAt: .distantPast,
    )

    private let drive = Expense(
        id: "e8", incurredOn: "2026-05-02", category: "Mileage", miles: 31, createdAt: .distantPast,
    )

    @Test
    func `a new expense starts today in the year shown, or on its last day for a past year`() {
        let now = day(2026, 12, 16)
        #expect(ExpenseForm(year: 2026, calendar: calendar, today: now).day == now)
        let past = ExpenseForm(year: 2025, calendar: calendar, today: now)
        #expect(calendar.dateComponents([.year, .month, .day], from: past.day) == DateComponents(
            year: 2025, month: 12, day: 31,
        ))
        // Nothing to save until it is a whole expense.
        #expect(past.save(calendar: calendar) == nil)
    }

    @Test
    func `an expense opens as it is, with nothing to save until she changes it`() {
        let spent = ExpenseForm(editing: parking, calendar: calendar)
        #expect(spent.kind == .spent)
        #expect(spent.category == "Parking")
        #expect(spent.note == "Flea market lot")
        #expect(spent.amountCents == 350)
        #expect(calendar.dateComponents([.year, .month, .day], from: spent.day) == DateComponents(
            year: 2026, month: 3, day: 14,
        ))
        #expect(spent.save(calendar: calendar) == nil)

        let miles = ExpenseForm(editing: drive, calendar: calendar)
        #expect(miles.kind == .miles)
        #expect(miles.miles == "31")
        #expect(miles.note.isEmpty)
        #expect(miles.save(calendar: calendar) == nil)
    }

    @Test
    func `a changed amount, day, or note is what Save sends, whole`() {
        var form = ExpenseForm(editing: parking, calendar: calendar)
        form.amountCents = 425
        #expect(form.save(calendar: calendar) == ExpenseWrite(
            incurredOn: "2026-03-14",
            category: "Parking",
            description: "Flea market lot",
            amount: .init(amountCents: 425, currency: .usd),
        ))
        form.day = day(2026, 3, 15)
        form.note = "  "
        #expect(form.save(calendar: calendar) == ExpenseWrite(
            incurredOn: "2026-03-15",
            category: "Parking",
            amount: .init(amountCents: 425, currency: .usd),
        ))
        // Put back as it was, there is nothing to save again.
        form = ExpenseForm(editing: parking, calendar: calendar)
        form.amountCents = 425
        form.amountCents = 350
        #expect(form.save(calendar: calendar) == nil)
    }

    @Test
    func `miles can be corrected, or turned into money spent, and a form that is not whole saves nothing`() {
        var form = ExpenseForm(editing: drive, calendar: calendar)
        form.miles = "34"
        #expect(form.save(calendar: calendar) == ExpenseWrite(incurredOn: "2026-05-02", category: "Mileage", miles: 34))
        form.miles = "0"
        #expect(form.milesError == "Enter whole miles, 1 to 2,000")
        #expect(form.save(calendar: calendar) == nil)
        form.kind = .spent
        #expect(form.save(calendar: calendar) == nil)
        form.category = " Tolls "
        form.amountCents = 600
        #expect(form.save(calendar: calendar) == ExpenseWrite(
            incurredOn: "2026-05-02",
            category: "Tolls",
            amount: .init(amountCents: 600, currency: .usd),
        ))
    }
}

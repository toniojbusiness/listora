import Foundation
import Testing
@testable import ConsignmentFeature

struct StatementMonthTests {
    @Test
    func `a month reads from and writes as the contract's YYYY-MM`() {
        #expect(StatementMonth("2026-11") == StatementMonth(year: 2026, month: 11))
        #expect(StatementMonth(year: 2026, month: 3).id == "2026-03")
        for text in ["2026-13", "2026-00", "2026-1", "26-11", "2026/11", "november", ""] {
            #expect(StatementMonth(text) == nil, "\(text) is not a month")
        }
    }

    @Test
    func `stepping crosses the year in both directions`() {
        let december = StatementMonth(year: 2026, month: 12)
        #expect(december.shifted(by: 1) == StatementMonth(year: 2027, month: 1))
        #expect(StatementMonth(year: 2027, month: 1).shifted(by: -1) == december)
        #expect(december.shifted(by: -12) == StatementMonth(year: 2025, month: 12))
        #expect(december.shifted(by: 0) == december)
        #expect(StatementMonth(year: 2026, month: 11) < december)
    }

    @Test
    func `a month is named as the seller reads it`() {
        #expect(StatementMonth(year: 2026, month: 11).title == "November 2026")
        #expect(StatementMonth(year: 2026, month: 11).name == "November")
        #expect(ConsignmentFormatting.monthTitle("2026-02") == "February 2026")
        #expect(ConsignmentFormatting.monthTitle("soon") == "soon")
    }

    @Test
    func `the month of a moment is the seller's, not UTC's`() {
        // 11 pm on November 30 in New York is already December in UTC.
        let late = newYorkCalendar.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 23)) ?? Date()
        #expect(StatementMonth.containing(late, calendar: newYorkCalendar).id == "2026-11")
        #expect(DayText.day(of: late, calendar: newYorkCalendar) == "2026-11-30")
    }

    @Test
    func `a day reads short, with its year only when it is another year's`() {
        #expect(DayText.short("2026-11-20", year: 2026) == "Nov 20")
        #expect(DayText.short("2025-11-20", year: 2026) == "Nov 20, 2025")
        #expect(DayText.short("2026-11-20") == "Nov 20, 2026")
        #expect(DayText.short("someday") == "someday")
    }

    @Test
    func `a supplies purchase is dated within the month shown, never after today`() {
        let november = StatementMonth(year: 2026, month: 11)
        let past = SupplyDays.range(of: november, today: "2026-12-13", calendar: newYorkCalendar)
        #expect(DayText.day(of: past.lowerBound, calendar: newYorkCalendar) == "2026-11-01")
        #expect(DayText.day(of: past.upperBound, calendar: newYorkCalendar) == "2026-11-30")

        let december = StatementMonth(year: 2026, month: 12)
        let current = SupplyDays.range(of: december, today: "2026-12-13", calendar: newYorkCalendar)
        #expect(DayText.day(of: current.lowerBound, calendar: newYorkCalendar) == "2026-12-01")
        #expect(DayText.day(of: current.upperBound, calendar: newYorkCalendar) == "2026-12-13")

        let leap = SupplyDays.range(
            of: StatementMonth(year: 2028, month: 2),
            today: "2028-06-01",
            calendar: newYorkCalendar,
        )
        #expect(DayText.day(of: leap.upperBound, calendar: newYorkCalendar) == "2028-02-29")
    }
}

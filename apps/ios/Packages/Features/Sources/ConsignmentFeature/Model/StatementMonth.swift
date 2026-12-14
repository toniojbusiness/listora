import Foundation

/// A calendar month in the seller's time zone, as the contract writes it: `2026-11`. Statements,
/// payday, the supplies log, and take-home are each for one month.
struct StatementMonth: Hashable, Comparable, Sendable {
    let year: Int
    /// 1 for January.
    let month: Int

    init(year: Int, month: Int) {
        self.year = year
        self.month = month
    }

    /// `2026-11`; nil for anything else.
    init?(_ text: String) {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count == 4, parts[1].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]), (1 ... 12).contains(month)
        else { return nil }
        self.init(year: year, month: month)
    }

    /// The month `date` falls in, in the calendar's time zone.
    static func containing(_ date: Date, calendar: Calendar) -> StatementMonth {
        let parts = calendar.dateComponents([.year, .month], from: date)
        return StatementMonth(year: parts.year ?? 2000, month: parts.month ?? 1)
    }

    /// `2026-11`, as the API takes it.
    var id: String {
        "\(String(format: "%04d", year))-\(String(format: "%02d", month))"
    }

    /// The month `steps` later (earlier for a negative number).
    func shifted(by steps: Int) -> StatementMonth {
        let index = year * 12 + (month - 1) + steps
        return StatementMonth(year: index / 12, month: index % 12 + 1)
    }

    /// "November 2026".
    var title: String {
        "\(name) \(String(year))"
    }

    /// "November", in the seller's language.
    var name: String {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        guard let middle = utc.date(from: DateComponents(year: year, month: month, day: 15, hour: 12)) else {
            return id
        }
        return middle.formatted(Date.FormatStyle(timeZone: .gmt).month(.wide))
    }

    static func < (lhs: StatementMonth, rhs: StatementMonth) -> Bool {
        (lhs.year, lhs.month) < (rhs.year, rhs.month)
    }
}

/// A day as the contract writes it, `2026-11-20`, with no time and no zone: the seller's own day.
enum DayText {
    /// `2026-11-20` for the day `date` falls on in the calendar's time zone.
    static func day(of date: Date, calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 2000, parts.month ?? 1, parts.day ?? 1)
    }

    /// Noon of the day in the calendar's time zone, for a date picker; nil for anything but a day.
    static func date(_ day: String, calendar: Calendar) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// "Nov 20" for a day of `year`, "Nov 20, 2025" for one of another year; the text as given
    /// when it is not a day.
    static func short(_ day: String, year: Int? = nil) -> String {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        guard let date = date(day, calendar: utc) else { return day }
        let sameYear = year.map { utc.component(.year, from: date) == $0 } ?? false
        var style = Date.FormatStyle(timeZone: .gmt).month(.abbreviated).day()
        if !sameYear {
            style = style.year()
        }
        return date.formatted(style)
    }
}

/// The days a supplies purchase of a month can be dated: the month's first day through its last,
/// or through today for the month that contains today, so it lands in the log being shown.
enum SupplyDays {
    static func range(of month: StatementMonth, today: String, calendar: Calendar) -> ClosedRange<Date> {
        let first = String(format: "%04d-%02d-01", month.year, month.month)
        let next = month.shifted(by: 1)
        let start = DayText.date(first, calendar: calendar) ?? Date()
        let nextStart = DayText.date(String(format: "%04d-%02d-01", next.year, next.month), calendar: calendar)
        let last = nextStart.flatMap { calendar.date(byAdding: .day, value: -1, to: $0) } ?? start
        let todayDate = DayText.date(today, calendar: calendar) ?? last
        return start ... max(start, min(last, todayDate))
    }
}

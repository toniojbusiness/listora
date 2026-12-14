import Foundation

/// A calendar day as the server sends it, `YYYY-MM-DD`: a pickup day, and the days that follow
/// from it. It is a day on the seller's own calendar and no moment in time, so it reads the same
/// in every time zone: it is shown as written and never shifted.
enum PickupDay {
    private static let utc = TimeZone(identifier: "UTC") ?? .gmt

    private static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = utc
        return calendar
    }

    /// Noon UTC of the day, for formatting; nil for anything that is not a real calendar day.
    static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").map { Int($0) }
        guard parts.count == 3, let year = parts[0], let month = parts[1], let date = parts[2] else { return nil }
        let components = DateComponents(year: year, month: month, day: date, hour: 12)
        guard let value = calendar.date(from: components) else { return nil }
        // The calendar rolls February 30 over into March; a real day reads back as written.
        let back = calendar.dateComponents([.year, .month, .day], from: value)
        return back.year == year && back.month == month && back.day == date ? value : nil
    }

    /// "Dec 15", or "Dec 15, 2027" for a day in another year than `now`'s; the day as written when
    /// it is not one.
    static func label(_ day: String, now: Date, locale: Locale = .current) -> String {
        guard let date = date(day) else { return day }
        var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: utc).month(.abbreviated).day()
        if calendar.component(.year, from: date) != Calendar.current.component(.year, from: now) {
            style = style.year()
        }
        return date.formatted(style)
    }

    /// The day `date` falls on in `calendar` (the device's), as the server takes it.
    static func string(from date: Date, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// The first moment of the day in `calendar` (the device's), for a date picker to start on.
    static func pickerDate(_ day: String, calendar: Calendar = .current) -> Date? {
        guard let noon = date(day) else { return nil }
        let parts = self.calendar.dateComponents([.year, .month, .day], from: noon)
        return calendar.date(from: parts)
    }
}

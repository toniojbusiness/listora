import Foundation

/// A screen showing what the device kept of the server's last answer, because the server cannot
/// be reached now (docs/features/offline.md). The screen says so with ``title`` and
/// ``lastUpdated(now:calendar:locale:)``, in every feature the same words.
public struct SavedCopy: Equatable, Sendable {
    /// When the copy was saved: the oldest part of what the screen shows.
    public let savedAt: Date

    public init(savedAt: Date) {
        self.savedAt = savedAt
    }

    /// The copy a read answered from, or nil when the server answered it just now.
    public init?(savedAt: Date?) {
        guard let savedAt else { return nil }
        self.init(savedAt: savedAt)
    }

    /// What the screen is showing, above ``lastUpdated(now:calendar:locale:)``.
    public static let title = "Can't reach Listora"
    /// The symbol beside ``title``.
    public static let systemImage = "wifi.slash"
    /// The button that reads the server again.
    public static let retryTitle = "Try again"

    /// "Showing your saved copy. Last updated today at 3:42 PM."
    public func message(now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        "Showing your saved copy. \(lastUpdated(now: now, calendar: calendar, locale: locale))."
    }

    /// "Last updated today at 3:42 PM", "Last updated yesterday at 9:05 AM", "Last updated Dec 12
    /// at 3:42 PM", and with the year once it is not this one. A fixed time, not "5 minutes ago":
    /// it stays true while the screen is open.
    public func lastUpdated(now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String {
        let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        let time = savedAt.formatted(style.hour().minute())
        let day: String = if calendar.isDate(savedAt, inSameDayAs: now) {
            "today"
        } else if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
                  calendar.isDate(savedAt, inSameDayAs: yesterday)
        {
            "yesterday"
        } else if calendar.isDate(savedAt, equalTo: now, toGranularity: .year) {
            savedAt.formatted(style.month(.abbreviated).day())
        } else {
            savedAt.formatted(style.month(.abbreviated).day().year())
        }
        return "Last updated \(day) at \(time)"
    }
}

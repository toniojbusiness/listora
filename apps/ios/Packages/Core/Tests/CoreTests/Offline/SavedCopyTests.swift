import Foundation
import Testing
@testable import Core

/// The words a screen showing a saved copy uses (docs/features/offline.md).
struct SavedCopyTests {
    private static let locale = Locale(identifier: "en_US")
    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Chicago") ?? .gmt
        return calendar
    }()

    private static func date(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)) ?? .now
    }

    private static let now = date(2026, 12, 13, 18, 30)

    private func line(_ savedAt: Date) -> String {
        SavedCopy(savedAt: savedAt).lastUpdated(now: Self.now, calendar: Self.calendar, locale: Self.locale)
    }

    @Test
    func `a copy saved today says today and the time`() {
        #expect(line(Self.date(2026, 12, 13, 15, 42)) == "Last updated today at 3:42\u{202F}PM")
        #expect(line(Self.date(2026, 12, 13, 0, 5)) == "Last updated today at 12:05\u{202F}AM")
    }

    @Test
    func `a copy saved the day before says yesterday, by the seller's own day`() {
        #expect(line(Self.date(2026, 12, 12, 23, 59)) == "Last updated yesterday at 11:59\u{202F}PM")
    }

    @Test
    func `an older copy says its day, with the year once it is not this one`() {
        #expect(line(Self.date(2026, 12, 11, 9, 5)) == "Last updated Dec 11 at 9:05\u{202F}AM")
        #expect(line(Self.date(2025, 12, 31, 9, 5)) == "Last updated Dec 31, 2025 at 9:05\u{202F}AM")
    }

    @Test
    func `the message says a saved copy is showing`() {
        let copy = SavedCopy(savedAt: Self.date(2026, 12, 13, 15, 42))
        #expect(
            copy.message(now: Self.now, calendar: Self.calendar, locale: Self.locale)
                == "Showing your saved copy. Last updated today at 3:42\u{202F}PM.",
        )
        #expect(SavedCopy.title == "Can't reach Listora")
    }

    @Test
    func `a read the server answered just now is no saved copy`() {
        #expect(SavedCopy(savedAt: nil) == nil)
        #expect(SavedCopy(savedAt: Self.now as Date?)?.savedAt == Self.now)
    }

    @Test
    func `what needs the internet says so in plain words`() {
        let ending = "needs the internet. Try again once you're back online."
        #expect(NeedsInternet.posting == "Posting to a marketplace \(ending)")
        #expect(NeedsInternet.markingPaid == "Marking a statement paid \(ending)")
        #expect(NeedsInternet.saving == "Saving a change \(ending)")
        #expect(NeedsInternet.message(for: "Moving items") == "Moving items \(ending)")
    }
}

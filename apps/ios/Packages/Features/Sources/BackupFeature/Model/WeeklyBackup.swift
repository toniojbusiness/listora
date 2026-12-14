import Foundation

/// The rules of the weekly backup (docs/features/backups.md). Pure.
///
/// - **Once a week.** A fresh full backup is due when the newest one kept on this device is a
///   week old or older, or when there is none. A full backup the seller made by hand counts: the
///   point is a copy no older than a week, not a second file on the same day.
/// - **Old ones go.** Each full backup holds every photo, so only the newest few are kept.
enum WeeklyBackup {
    /// How old the newest full backup may get before a new one is made.
    static let interval: TimeInterval = 7 * 24 * 60 * 60
    /// How many full backups stay on the device.
    static let kept = 2
    /// How old the newest backup may get, with the weekly backup on, before the seller is told
    /// it is not being made.
    static let overdueAfter: TimeInterval = 14 * 24 * 60 * 60

    /// Whether a new full backup is due now.
    static func isDue(newest: Date?, now: Date) -> Bool {
        guard let newest else { return true }
        // A copy dated in the future (the clock was set back) does not hold the next one off forever.
        return now.timeIntervalSince(newest) >= interval || newest.timeIntervalSince(now) > interval
    }

    /// Whether the weekly backup has fallen behind.
    static func isOverdue(newest: Date?, now: Date) -> Bool {
        guard let newest else { return false }
        return now.timeIntervalSince(newest) >= overdueAfter
    }

    /// The copies to delete so that only the newest ``kept`` stay.
    static func toPrune(_ copies: [BackupCopy]) -> [BackupCopy] {
        Array(copies.sorted { $0.madeAt > $1.madeAt }.dropFirst(kept))
    }
}

/// A full backup kept on this device.
struct BackupCopy: Equatable, Identifiable, Sendable {
    let url: URL
    let madeAt: Date
    let byteCount: Int

    var id: URL {
        url
    }

    var fileName: String {
        url.lastPathComponent
    }

    /// Whether `other` is this copy's file, however each path was spelled (`/var` and
    /// `/private/var` are one place).
    func isFile(at other: URL) -> Bool {
        url.resolvingSymlinksInPath().path == other.resolvingSymlinksInPath().path
    }
}

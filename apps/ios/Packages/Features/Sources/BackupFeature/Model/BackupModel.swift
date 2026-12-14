import CryptoKit
import Foundation
import Observation

/// What the Backup screen shows and does (docs/features/backups.md): "Back up now" for the
/// small backup and the full one, the weekly full backup and its saved password, and the full
/// backups kept on this device. Everything here is per signed-in person: their own folder, their
/// own saved password.
@MainActor
@Observable
public final class BackupModel {
    enum Phase: Equatable {
        case idle
        case working(BackupProgress)
        /// The zip is on the device, ready to share or save.
        case ready(BuiltBackup)
        /// The backup was not made; `message` is safe to show.
        case failed(message: String)

        var isWorking: Bool {
            if case .working = self {
                return true
            }
            return false
        }
    }

    /// The small backup, made to email.
    private(set) var small: Phase = .idle
    /// The full backup, made by hand or by the weekly schedule.
    private(set) var full: Phase = .idle
    /// The full backups kept on this device, newest first.
    private(set) var copies: [BackupCopy] = []
    /// True while a password is saved here for the weekly backup.
    private(set) var weeklyIsOn = false
    /// Why this week's backup was not made, until one is.
    private(set) var weeklyFailure: String?
    /// True once the copies and the weekly setting were read, so the screen never shows a guess.
    private(set) var hasLoaded = false

    private let dependencies: BackupDependencies
    /// Which run is the current one; a progress report of an earlier one is dropped.
    private var smallRun = 0
    private var fullRun = 0

    init(dependencies: BackupDependencies) {
        self.dependencies = dependencies
    }

    /// Whether anyone is signed in; signed out, nothing here runs.
    var isSignedIn: Bool {
        dependencies.account() != nil
    }

    // MARK: Reading

    /// Reads the copies on this device and whether the weekly backup is on.
    func load() {
        guard let account = dependencies.account() else {
            copies = []
            weeklyIsOn = false
            hasLoaded = false
            return
        }
        copies = library(account).copies()
        weeklyIsOn = dependencies.passwords.password(for: account) != nil
        hasLoaded = true
    }

    /// The line under Settings > Business > Backup; nil until the copies were read.
    var summary: (text: String, needsAttention: Bool)? {
        guard hasLoaded else { return nil }
        let now = dependencies.now()
        let newest = copies.first?.madeAt
        let behind = weeklyIsOn
            && (WeeklyBackup.isOverdue(newest: newest, now: now) || (newest == nil && weeklyFailure != nil))
        guard let newest else {
            return (weeklyIsOn ? "Weekly backup on · none made yet" : "No full backup yet", behind)
        }
        let made = "Last full backup \(Self.daysAgo(newest, now: now, calendar: dependencies.calendar))"
        return (weeklyIsOn ? "\(made) · weekly on" : made, behind)
    }

    /// `today`, `yesterday`, `12 days ago`: how long ago a backup was made, in the seller's days.
    static func daysAgo(_ date: Date, now: Date, calendar: Calendar) -> String {
        let madeDay = calendar.startOfDay(for: date)
        let today = calendar.startOfDay(for: now)
        let days = calendar.dateComponents([.day], from: madeDay, to: today).day ?? 0
        switch days {
        case ...0: return "today"
        case 1: return "yesterday"
        default: return "\(days) days ago"
        }
    }

    // MARK: Back up now

    /// Makes the small backup, for the share sheet.
    func makeSmall() async {
        guard dependencies.account() != nil, !small.isWorking else { return }
        smallRun += 1
        let run = smallRun
        small = .working(.reading)
        let builder = dependencies.makeBuilder(dependencies.smallStagingDirectory)
        do {
            let built = try await builder.build(.small, into: dependencies.smallDirectory) { [weak self] progress in
                Task { @MainActor in self?.report(progress, kind: .small, run: run) }
            }
            guard smallRun == run else { return }
            small = .ready(built)
        } catch {
            guard smallRun == run else { return }
            small = .failed(message: error.message)
        }
    }

    /// Makes the full backup, locked with `password`, and keeps it on this device. With
    /// `keepsPassword` the password is saved here for the weekly backup. Answers whether the
    /// backup was made.
    @discardableResult
    func makeFull(password: String, keepsPassword: Bool) async -> Bool {
        guard let account = dependencies.account(), !full.isWorking, let built = await buildFull(
            account: account,
            password: password,
        ) else { return false }
        full = .ready(built)
        if keepsPassword {
            keepPassword(password, account: account)
        }
        return true
    }

    /// Forgets the made backups' "ready" state, as when the seller leaves the screen.
    func dismissResults() {
        if case .ready = small {
            small = .idle
        }
        if case .ready = full {
            full = .idle
        }
    }

    // MARK: Every week

    /// Makes this week's full backup when one is due, with the saved password. Called when the
    /// app opens or comes back. Without a saved password, or with a copy newer than a week, it
    /// does nothing.
    func runWeeklyIfDue() async {
        load()
        guard let account = dependencies.account(), !full.isWorking,
              let password = dependencies.passwords.password(for: account),
              WeeklyBackup.isDue(newest: copies.first?.madeAt, now: dependencies.now())
        else {
            return
        }
        if await buildFull(account: account, password: password) != nil {
            full = .idle
        } else if case let .failed(message) = full {
            // The screen's own "Back up now" did not fail; the weekly one did.
            weeklyFailure = message
            full = .idle
        }
    }

    /// Turns the weekly backup on with this password, or changes its password. Answers false
    /// when the device refused to keep it. The caller then runs ``runWeeklyIfDue()``.
    func turnOnWeekly(password: String) -> Bool {
        guard let account = dependencies.account() else { return false }
        let kept = keepPassword(password, account: account)
        copies = library(account).copies()
        hasLoaded = true
        return kept
    }

    /// Turns the weekly backup off and forgets the saved password. The copies stay.
    func turnOffWeekly() {
        guard let account = dependencies.account() else { return }
        dependencies.passwords.remove(for: account)
        weeklyIsOn = false
        weeklyFailure = nil
    }

    // MARK: Copies

    func delete(_ copy: BackupCopy) {
        guard let account = dependencies.account() else { return }
        // Compared while the file is still there: a path to nothing does not resolve.
        if case let .ready(built) = full, copy.isFile(at: built.url) {
            full = .idle
        }
        library(account).delete(copy)
        load()
    }

    /// The session ended: the next person sees nothing of this one. The files stay on the
    /// device, under the account that made them.
    func signedOut() {
        smallRun += 1
        fullRun += 1
        small = .idle
        full = .idle
        copies = []
        weeklyIsOn = false
        weeklyFailure = nil
        hasLoaded = false
    }

    /// Deletes every backup kept on this device, every staged photo, and every saved password,
    /// whoever they belong to: the UI tests' fresh start (`LISTORA_RESET_LOCAL_DATA`).
    func resetLocalData() {
        dependencies.passwords.removeAll()
        for directory in dependencies.localDirectories {
            try? FileManager.default.removeItem(at: directory)
        }
        signedOut()
    }

    // MARK: Private

    private func buildFull(account: String, password: String) async -> BuiltBackup? {
        fullRun += 1
        let run = fullRun
        full = .working(.reading)
        let builder = dependencies.makeBuilder(dependencies.stagingDirectory(account))
        let directory = dependencies.libraryDirectory(account)
        do {
            let built = try await builder.build(.full(password: password), into: directory) { [weak self] progress in
                Task { @MainActor in self?.report(progress, kind: .full, run: run) }
            }
            guard fullRun == run else { return nil }
            library(account).prune()
            weeklyFailure = nil
            load()
            return built
        } catch {
            guard fullRun == run else { return nil }
            full = .failed(message: error.message)
            return nil
        }
    }

    @discardableResult
    private func keepPassword(_ password: String, account: String) -> Bool {
        guard dependencies.passwords.save(password, for: account) else {
            weeklyFailure = "This device couldn't keep the password, so the weekly backup is off."
            weeklyIsOn = false
            return false
        }
        weeklyIsOn = true
        weeklyFailure = nil
        return true
    }

    private func report(_ progress: BackupProgress, kind: BackupKind, run: Int) {
        switch kind {
        case .small:
            if smallRun == run, small.isWorking {
                small = .working(progress)
            }
        case .full:
            if fullRun == run, full.isWorking {
                full = .working(progress)
            }
        }
    }

    private func library(_ account: String) -> BackupLibrary {
        BackupLibrary(directory: dependencies.libraryDirectory(account))
    }
}

/// What the model is built from; the tests swap each part.
struct BackupDependencies {
    /// The signed-in person's key (``BackupAccount/key(forIdentity:)``); nil when signed out.
    var account: @MainActor () -> String?
    var passwords: any BackupPasswordStore
    /// A builder that stages photos in the given folder.
    var makeBuilder: @MainActor (_ stagingDirectory: URL) -> BackupBuilder
    /// Where an account's full backups are kept.
    var libraryDirectory: @MainActor (_ account: String) -> URL
    /// Where an account's photos wait while its full backup is made.
    var stagingDirectory: @MainActor (_ account: String) -> URL
    /// Where the small backup is written for the share sheet; not kept.
    var smallDirectory: URL
    var smallStagingDirectory: URL
    /// The folders that hold everything this feature keeps on the device, for every person.
    var localDirectories: [URL] = []
    var now: @MainActor () -> Date = { Date() }
    var calendar: Calendar = .current
}

/// The signed-in person as a folder and Keychain name: a short hash of who they are, so neither
/// holds an email address or a sign-in id.
public enum BackupAccount {
    public static func key(forIdentity identity: String) -> String {
        SHA256.hash(data: Data(identity.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
    }
}

/// The parts of a password form: the password typed twice, and whether to keep it.
struct BackupPasswordForm: Equatable {
    var password = ""
    var again = ""
    /// Keep the password on this device for the weekly backup.
    var keepsPassword = true

    var passwordProblem: String? {
        password.isEmpty ? nil : BackupPassword.problem(with: password)
    }

    var againProblem: String? {
        BackupPassword.confirmationProblem(password: password, again: again)
    }

    var canSubmit: Bool {
        BackupPassword.isAccepted(password: password, again: again)
    }
}

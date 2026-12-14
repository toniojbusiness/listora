import CryptoKit
import Foundation
import Synchronization

/// One answer of the server as the device keeps it: the body exactly as it arrived, and when.
struct SavedAnswer: Codable, Equatable, Sendable {
    var savedAt: Date
    /// The answer's `Content-Type`, which the generated client reads the body by.
    var contentType: String?
    var body: Data
}

/// The answers the device keeps so a screen has something to show with no connection
/// (docs/features/offline.md): the last answer to each read a screen opted into
/// (``OfflineRead``), in files in the app's own storage.
///
/// They hold what the screens show, client names and contact details among it, so:
///
/// - they are one account's at a time. The store is told whose (``follow(_:)``), keeps and
///   answers nothing until it is, and erases everything when the account signs out or another
///   signs in. A save that arrives after its account left is dropped.
/// - every file is written with iOS data protection (unreadable while the device is locked),
///   stays out of device backups, and is named by a hash, so no name, email, or address is in a
///   path.
/// - nothing here is logged.
///
/// An answer not saved again for ``Limits/maxAge`` is removed, and the oldest go first once the
/// files outgrow ``Limits/maxBytes``.
public final class SavedAnswerStore: Sendable {
    /// When the store lets go of answers on its own.
    public struct Limits: Sendable {
        /// An answer older than this is removed: nobody has read it in that long.
        public var maxAge: TimeInterval
        /// The most the files take; past it the oldest are removed.
        public var maxBytes: Int
        /// An answer larger than this is not kept. The lists and screens saved are far smaller.
        public var maxAnswerBytes: Int

        public init(
            maxAge: TimeInterval = 60 * 24 * 60 * 60,
            maxBytes: Int = 64 * 1024 * 1024,
            maxAnswerBytes: Int = 8 * 1024 * 1024,
        ) {
            self.maxAge = maxAge
            self.maxBytes = maxBytes
            self.maxAnswerBytes = maxAnswerBytes
        }
    }

    /// The app's store, in Application Support. Screens reach it through every ``APIClient``.
    public static let onDevice = SavedAnswerStore(directory: defaultDirectory())

    /// Application Support is the app's own and is never purged by the system; the folder is
    /// marked to stay out of backups.
    public static func defaultDirectory() -> URL {
        URL.applicationSupportDirectory.appending(path: "Offline/SavedAnswers", directoryHint: .isDirectory)
    }

    /// Every file is unreadable while the device is locked, and replaced in one step.
    static let writingOptions: Data.WritingOptions = [.atomic, .completeFileProtection]

    /// Saves between two looks at the limits.
    private static let savesPerPrune = 50

    private struct State {
        /// The folder of the account the answers belong to; nil while there is none.
        var account: String?
        var savesSincePrune = 0
        var prunedOnce = false
    }

    private let directory: URL
    private let limits: Limits
    /// The time an answer is saved at.
    let now: @Sendable () -> Date
    /// Guards the account and every change to the files, so an erase and a save never interleave.
    private let state = Mutex(State())

    public init(directory: URL, limits: Limits = Limits(), now: @escaping @Sendable () -> Date = Date.init) {
        self.directory = directory
        self.limits = limits
        self.now = now
    }

    /// Keeps the store with the session: what is on the device now is erased unless it is this
    /// account's, and from here on a sign-out or another account's sign-in erases it at once.
    public func follow(_ accessTokens: any AccessTokenProvider) {
        accountChanged(to: accessTokens.account)
        accessTokens.onAccountChange { [weak self] account in
            self?.accountChanged(to: account)
        }
    }

    /// The account the answers are kept for from now on; nil when nobody is signed in. Anything
    /// kept for another account, or with nobody signed in, is erased.
    public func accountChanged(to account: String?) {
        let folder = account.map(Self.name(for:))
        state.withLock { state in
            state.account = folder
            let kept = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
            for name in kept where name != folder {
                try? FileManager.default.removeItem(at: directory.appending(path: name))
            }
        }
    }

    /// The answer kept for `key`, when `account` is the one the store keeps answers for.
    func answer(for key: String, account: String) -> SavedAnswer? {
        let folder = Self.name(for: account)
        return state.withLock { state in
            guard state.account == folder else { return nil }
            let file = file(for: key, in: folder)
            guard let data = try? Data(contentsOf: file) else { return nil }
            guard let answer = try? PropertyListDecoder().decode(SavedAnswer.self, from: data) else {
                // Not an answer this build can read: it is of no use to keep.
                try? FileManager.default.removeItem(at: file)
                return nil
            }
            return answer
        }
    }

    /// Whether an answer is kept for `key`, without reading it.
    func hasAnswer(for key: String, account: String) -> Bool {
        let folder = Self.name(for: account)
        return state.withLock { state in
            state.account == folder && FileManager.default.fileExists(atPath: file(for: key, in: folder).path)
        }
    }

    /// Keeps `answers`, each replacing the one kept for its key, when `account` is still the one
    /// the store keeps answers for. An answer that cannot be written (the device is locked, the
    /// disk is full) is skipped: the copy is a convenience, never an error to show.
    func save(_ answers: [(key: String, answer: SavedAnswer)], account: String) {
        let folder = Self.name(for: account)
        state.withLock { state in
            guard state.account == folder, !answers.isEmpty else { return }
            let accountDirectory = directory.appending(path: folder, directoryHint: .isDirectory)
            guard prepare(accountDirectory) else { return }
            let encoder = PropertyListEncoder()
            encoder.outputFormat = .binary
            for (key, answer) in answers where answer.body.count <= limits.maxAnswerBytes {
                guard let data = try? encoder.encode(answer) else { continue }
                try? data.write(to: file(for: key, in: folder), options: Self.writingOptions)
            }
            state.savesSincePrune += 1
            if !state.prunedOnce || state.savesSincePrune >= Self.savesPerPrune {
                state.prunedOnce = true
                state.savesSincePrune = 0
                prune(accountDirectory)
            }
        }
    }

    /// Removes the answer kept for `key`: the server said what it answered is gone.
    func remove(_ key: String, account: String) {
        let folder = Self.name(for: account)
        state.withLock { state in
            guard state.account == folder else { return }
            try? FileManager.default.removeItem(at: file(for: key, in: folder))
        }
    }

    /// The folders exist, protected and out of backups. New files in a protected folder are
    /// protected too, whatever wrote them.
    private func prepare(_ accountDirectory: URL) -> Bool {
        let files = FileManager.default
        guard !files.fileExists(atPath: accountDirectory.path) else { return true }
        do {
            try files.createDirectory(
                at: accountDirectory,
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.complete],
            )
        } catch {
            return false
        }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var root = directory
        try? root.setResourceValues(values)
        return true
    }

    /// Drops the answers too old to matter, then the oldest until the rest fit.
    private func prune(_ accountDirectory: URL) {
        let files = FileManager.default
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
        let urls = (try? files.contentsOfDirectory(
            at: accountDirectory,
            includingPropertiesForKeys: Array(keys),
        )) ?? []
        let oldest = now().addingTimeInterval(-limits.maxAge)
        var kept: [KeptFile] = []
        for url in urls {
            let values = try? url.resourceValues(forKeys: keys)
            let saved = values?.contentModificationDate ?? .distantPast
            if saved < oldest {
                try? files.removeItem(at: url)
            } else {
                kept.append(KeptFile(url: url, saved: saved, bytes: values?.fileSize ?? 0))
            }
        }
        var bytes = kept.reduce(0) { $0 + $1.bytes }
        for file in kept.sorted(by: { $0.saved < $1.saved }) where bytes > limits.maxBytes {
            try? files.removeItem(at: file.url)
            bytes -= file.bytes
        }
    }

    /// An answer's file as the limits see it.
    private struct KeptFile {
        let url: URL
        let saved: Date
        let bytes: Int
    }

    private func file(for key: String, in folder: String) -> URL {
        directory.appending(path: folder, directoryHint: .isDirectory).appending(path: Self.name(for: key))
    }

    /// A name that says nothing about what it names: an account or a request in a path would put
    /// an email or a client's id where a file listing shows it.
    private static func name(for text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

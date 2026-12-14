import Foundation
import Testing
@testable import BackupFeature

struct BackupPasswordTests {
    @Test
    func `takes a password of the English keyboard, eight characters or more`() {
        for password in [
            "correct horse 9!",
            "12345678",
            "aB3$%^&*()_+-=[]{};':\",./<>?`~|\\",
            String(repeating: "x", count: 64),
        ] {
            #expect(BackupPassword.problem(with: password) == nil, "\(password)")
        }
    }

    @Test
    func `says what is wrong with one it cannot take`() {
        #expect(BackupPassword.problem(with: "short 7") == "Use at least 8 characters.")
        #expect(BackupPassword.problem(with: "") == "Use at least 8 characters.")
        #expect(BackupPassword.problem(with: String(repeating: "x", count: 65)) == "Use at most 64 characters.")
        // Unzip apps disagree on how to read these, so the backup might not open.
        for password in ["café au lait", "pass\u{1F512}word", "curly ’quote’", "tab\tinside", "line\nbreak"] {
            #expect(BackupPassword.problem(with: password)?.hasPrefix("Use only letters") == true, "\(password)")
        }
        #expect(BackupPassword.problem(with: " leading space") == "Don't start or end the password with a space.")
        #expect(BackupPassword.problem(with: "trailing space ") == "Don't start or end the password with a space.")
    }

    @Test
    func `asks for the password twice, and takes it only when both match`() {
        var form = BackupPasswordForm()
        #expect(form.passwordProblem == nil)
        #expect(!form.canSubmit)
        form.password = "correct horse 9!"
        #expect(form.againProblem == nil)
        #expect(!form.canSubmit)
        form.again = "correct horse 9"
        #expect(form.againProblem == "The two passwords don't match.")
        #expect(!form.canSubmit)
        form.again = "correct horse 9!"
        #expect(form.againProblem == nil)
        #expect(form.canSubmit)
        form.password = "short"
        form.again = "short"
        #expect(form.passwordProblem == "Use at least 8 characters.")
        #expect(!form.canSubmit)
        // Kept for the weekly backup unless the seller says otherwise.
        #expect(BackupPasswordForm().keepsPassword)
    }

    @Test
    func `keeps a password per person, and forgets it`() {
        let store = InMemoryBackupPasswordStore()
        #expect(store.password(for: "a") == nil)
        #expect(store.save("correct horse 9!", for: "a"))
        #expect(store.password(for: "a") == "correct horse 9!")
        #expect(store.password(for: "b") == nil)
        store.remove(for: "a")
        #expect(store.password(for: "a") == nil)
    }

    @Test
    func `names a person's folder by a hash, never by who they are`() {
        let key = BackupAccount.key(forIdentity: "https://issuer.example.com|zelda.quimby@example.com")
        #expect(key.count == 24)
        let isHex = key.allSatisfy(\.isHexDigit)
        #expect(isHex)
        #expect(key == BackupAccount.key(forIdentity: "https://issuer.example.com|zelda.quimby@example.com"))
        #expect(key != BackupAccount.key(forIdentity: "https://issuer.example.com|otto.marlowe@example.com"))
    }
}

struct WeeklyBackupTests {
    private let now = Date(timeIntervalSince1970: 1_797_200_000)

    private func daysAgo(_ days: Double) -> Date {
        now.addingTimeInterval(-days * 86400)
    }

    private func copy(_ name: String, daysAgo days: Double) -> BackupCopy {
        BackupCopy(url: URL(filePath: "/backups/\(name).zip"), madeAt: daysAgo(days), byteCount: 1)
    }

    @Test
    func `a backup is due when there is none, or the newest is a week old`() {
        #expect(WeeklyBackup.isDue(newest: nil, now: now))
        #expect(!WeeklyBackup.isDue(newest: now, now: now))
        #expect(!WeeklyBackup.isDue(newest: daysAgo(6.99), now: now))
        #expect(WeeklyBackup.isDue(newest: daysAgo(7), now: now))
        #expect(WeeklyBackup.isDue(newest: daysAgo(30), now: now))
    }

    @Test
    func `a copy dated ahead of the clock does not hold the next one off for good`() {
        #expect(!WeeklyBackup.isDue(newest: daysAgo(-1), now: now))
        #expect(WeeklyBackup.isDue(newest: daysAgo(-8), now: now))
    }

    @Test
    func `the weekly backup has fallen behind after two weeks`() {
        #expect(!WeeklyBackup.isOverdue(newest: nil, now: now))
        #expect(!WeeklyBackup.isOverdue(newest: daysAgo(13), now: now))
        #expect(WeeklyBackup.isOverdue(newest: daysAgo(14), now: now))
    }

    @Test
    func `only the two newest full backups are kept`() {
        #expect(WeeklyBackup.kept == 2)
        let copies = [copy("b", daysAgo: 7), copy("d", daysAgo: 21), copy("a", daysAgo: 0), copy("c", daysAgo: 14)]
        #expect(WeeklyBackup.toPrune(copies).map(\.fileName) == ["c.zip", "d.zip"])
        #expect(WeeklyBackup.toPrune(Array(copies.prefix(2))).isEmpty)
        #expect(WeeklyBackup.toPrune([]).isEmpty)
    }
}

struct BackupLibraryTests {
    private let scratch = Scratch()

    private func file(_ name: String, madeAt: Date, in library: BackupLibrary) throws {
        try FileManager.default.createDirectory(at: library.directory, withIntermediateDirectories: true)
        let url = library.directory.appending(path: name)
        try Data("zip".utf8).write(to: url)
        try FileManager.default.setAttributes([.creationDate: madeAt], ofItemAtPath: url.path)
    }

    @Test
    func `lists the zips of the folder, newest first, and nothing else`() throws {
        let library = BackupLibrary(directory: scratch.folder("library"))
        #expect(library.copies().isEmpty)
        let base = Date(timeIntervalSince1970: 1_797_200_000)
        try file("Listora full backup 2026-12-06.zip", madeAt: base, in: library)
        try file("Listora full backup 2026-12-13.zip", madeAt: base.addingTimeInterval(7 * 86400), in: library)
        try file(".half-written.partial", madeAt: base, in: library)
        try file("notes.txt", madeAt: base, in: library)
        let copies = library.copies()
        #expect(copies.map(\.fileName) == ["Listora full backup 2026-12-13.zip", "Listora full backup 2026-12-06.zip"])
        #expect(copies.first?.byteCount == 3)
        #expect(copies.first?.madeAt == base.addingTimeInterval(7 * 86400))
    }

    @Test
    func `pruning keeps the two newest and clears what an interrupted backup left`() throws {
        let library = BackupLibrary(directory: scratch.folder("library"))
        let base = Date(timeIntervalSince1970: 1_797_200_000)
        for week in 0 ..< 4 {
            try file("week-\(week).zip", madeAt: base.addingTimeInterval(Double(week) * 7 * 86400), in: library)
        }
        try file(".half-written.partial", madeAt: base, in: library)
        library.prune()
        #expect(scratch.files(in: "library") == ["week-2.zip", "week-3.zip"])
        library.delete(library.copies()[0])
        #expect(scratch.files(in: "library") == ["week-2.zip"])
    }

    @Test
    func `a person's backups are under Documents, in a folder of their own`() {
        let directory = BackupLibrary.directory(forAccount: "abc123")
        #expect(directory.path.hasSuffix("/Documents/Backups/abc123"))
    }
}

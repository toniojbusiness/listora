import APIClient
import Foundation
import Testing
@testable import BackupFeature

/// The Backup screen's model: "Back up now" for both backups, the copies kept on the device,
/// and one person's backups kept from the next.
@MainActor
struct BackupModelTests: BackupModelSuite {
    let fixture = BackupModelFixture()

    // MARK: Back up now

    @Test
    func `the small backup is made for the share sheet, and is not kept with the full ones`() async throws {
        let model = model()
        model.load()
        await model.makeSmall()
        guard case let .ready(built) = model.small else {
            Issue.record("the small backup was not made: \(model.small)")
            return
        }
        #expect(built.url.lastPathComponent == "Listora records 2026-12-13.zip")
        #expect(try ZipArchiveReader(url: built.url).paths == ["Read me.txt", "Items.csv"])
        #expect(model.copies.isEmpty)
        #expect(model.full == .idle)
    }

    @Test
    func `a small backup that fails says why, and can be tried again`() async {
        let model = model()
        service.fail(with: .networkUnavailable)
        await model.makeSmall()
        #expect(model.small == .failed(message: "Can't reach Listora. Check that you are online."))
        service.fail(with: nil)
        await model.makeSmall()
        #expect(model.small.isReady)
    }

    @Test
    func `the full backup is locked, kept on the device, and its password saved for the weekly one`() async throws {
        let model = model()
        model.load()
        #expect(model.summary?.text == "No full backup yet")
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        guard case let .ready(built) = model.full else {
            Issue.record("the full backup was not made: \(model.full)")
            return
        }
        #expect(model.copies.map(\.fileName) == ["Listora full backup 2026-12-13.zip"])
        #expect(model.copies.first?.isFile(at: built.url) == true)
        #expect(model.copies.first?.madeAt == clock.now)
        let zip = try ZipArchiveReader(url: built.url)
        #expect(try zip.text(of: "Clients.csv", password: Sample.password) == Sample.clientsSheet)
        #expect(model.weeklyIsOn)
        #expect(passwords.password(for: session.account ?? "") == Sample.password)
        #expect(model.summary?.text == "Last full backup today · weekly on")
        #expect(model.summary?.needsAttention == false)
    }

    @Test
    func `a password the seller does not want kept is not kept`() async {
        let model = model()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: false))
        #expect(!model.weeklyIsOn)
        #expect(passwords.password(for: session.account ?? "") == nil)
        #expect(model.summary?.text == "Last full backup today")
    }

    @Test
    func `a full backup that fails says why and keeps nothing`() async {
        let model = model()
        photos.set(shirt.photo.url, .unreachable)
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true) == false)
        guard case let .failed(message) = model.full else {
            Issue.record("expected a failure: \(model.full)")
            return
        }
        #expect(message.hasPrefix("Couldn't get all your photos."))
        #expect(model.copies.isEmpty)
        // A backup that was never made turns nothing on.
        #expect(!model.weeklyIsOn)
        #expect(model.weeklyFailure == nil)
    }

    // MARK: Copies and people

    @Test
    func `a kept backup can be deleted`() async throws {
        let model = model()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: false))
        let copy = try #require(model.copies.first)
        model.delete(copy)
        #expect(model.copies.isEmpty)
        #expect(model.full == .idle)
        #expect(!FileManager.default.fileExists(atPath: copy.url.path))
    }

    @Test
    func `the next person to sign in sees none of the last one's backups or password`() async {
        let model = model()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        model.signedOut()
        session.account = nil
        model.load()
        #expect(model.copies.isEmpty)
        #expect(model.summary == nil)
        #expect(!model.isSignedIn)
        await model.makeSmall()
        await model.runWeeklyIfDue()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true) == false)
        #expect(fullCalls == 1)

        session.account = "someone-else"
        model.load()
        #expect(model.copies.isEmpty)
        #expect(!model.weeklyIsOn)
        #expect(model.summary?.text == "No full backup yet")

        // The first person's are still theirs when they come back.
        session.account = TestSession.first
        model.load()
        #expect(model.copies.count == 1)
        #expect(model.weeklyIsOn)
    }

    @Test
    func `a fresh start deletes every backup, staged photo, and saved password on the device`() async {
        let scratch = scratch
        var everything = fixture.dependencies()
        everything.localDirectories = [scratch.directory]
        let model = BackupModel(dependencies: everything)
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        model.resetLocalData()
        #expect(passwords.password(for: TestSession.first) == nil)
        #expect(!FileManager.default.fileExists(atPath: scratch.directory.path))
        model.load()
        #expect(model.copies.isEmpty)
        #expect(!model.weeklyIsOn)
    }

    @Test
    func `says how long ago a backup was made, in days`() {
        let calendar = Calendar(identifier: .gregorian)
        let now = Date(timeIntervalSince1970: 1_797_200_000)
        #expect(BackupModel.daysAgo(now, now: now, calendar: calendar) == "today")
        #expect(BackupModel.daysAgo(now.addingTimeInterval(-86400), now: now, calendar: calendar) == "yesterday")
        #expect(BackupModel.daysAgo(now.addingTimeInterval(-12 * 86400), now: now, calendar: calendar) == "12 days ago")
        #expect(BackupModel.daysAgo(now.addingTimeInterval(86400), now: now, calendar: calendar) == "today")
    }

    @Test
    func `the card says what a backup is doing and what was made`() {
        #expect(BackupCard.progressText(.photos(done: 12, total: 40)) == "Getting your photos: 12 of 40")
        let url = URL(filePath: "/backups/Listora full backup 2026-12-13.zip")
        let made = BuiltBackup(url: url, kind: .full, byteCount: 2_500_000, photoCount: 40, photosLeftOut: 1)
        let text = BackupCard.readyText(made)
        #expect(text.hasPrefix("Listora full backup 2026-12-13.zip, "))
        #expect(text.contains("40 photos. Kept on this device."))
        #expect(text.hasSuffix("1 photo was deleted meanwhile and is not in it."))
    }
}

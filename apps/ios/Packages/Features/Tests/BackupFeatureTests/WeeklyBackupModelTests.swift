import APIClient
import Foundation
import Testing
@testable import BackupFeature

/// The weekly backup: made once a week with the saved password, the oldest copies pruned, and
/// a week that fails said so and tried again.
@MainActor
struct WeeklyBackupModelTests: BackupModelSuite {
    let fixture = BackupModelFixture()

    // MARK: Every week

    @Test
    func `without a saved password no weekly backup is made`() async {
        let model = model()
        await model.runWeeklyIfDue()
        #expect(service.calls.isEmpty)
        #expect(model.copies.isEmpty)
        #expect(model.summary?.text == "No full backup yet")
    }

    @Test
    func `the weekly backup is made once a week, and only the two newest are kept`() async throws {
        let model = model()
        #expect(model.turnOnWeekly(password: Sample.password))
        #expect(model.summary?.text == "Weekly backup on · none made yet")

        // The first time the app opens with it on, one is made.
        await model.runWeeklyIfDue()
        #expect(fullCalls == 1)
        #expect(model.copies.map(\.fileName) == ["Listora full backup 2026-12-13.zip"])
        #expect(model.full == .idle)

        // Opening the app again that week makes no second one.
        await model.runWeeklyIfDue()
        clock.advance(days: 6.9)
        await model.runWeeklyIfDue()
        #expect(fullCalls == 1)

        // A week on, the next one is made.
        clock.advance(days: 0.2)
        serveFull(day: "2026-12-20")
        await model.runWeeklyIfDue()
        #expect(fullCalls == 2)
        #expect(model.copies.map(\.fileName) == [
            "Listora full backup 2026-12-20.zip",
            "Listora full backup 2026-12-13.zip",
        ])

        // And a week after that: the oldest goes.
        clock.advance(days: 7)
        serveFull(day: "2026-12-27")
        await model.runWeeklyIfDue()
        #expect(fullCalls == 3)
        #expect(model.copies.map(\.fileName) == [
            "Listora full backup 2026-12-27.zip",
            "Listora full backup 2026-12-20.zip",
        ])
        #expect(scratch.files(in: "library-\(session.account ?? "")") == [
            "Listora full backup 2026-12-20.zip",
            "Listora full backup 2026-12-27.zip",
        ])
        // Each is locked with the saved password.
        let newest = try #require(model.copies.first)
        #expect(try ZipArchiveReader(url: newest.url).text(of: "Clients.csv", password: Sample.password)
            == Sample.clientsSheet)
        #expect(model.summary?.text == "Last full backup today · weekly on")
    }

    @Test
    func `a full backup made by hand counts as this week's`() async {
        let model = model()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        clock.advance(days: 3)
        await model.runWeeklyIfDue()
        #expect(fullCalls == 1)
        #expect(model.summary?.text == "Last full backup 3 days ago · weekly on")
    }

    @Test
    func `a weekly backup that fails says so, is tried again, and asks for attention once it falls behind`() async {
        let model = model()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        model.dismissResults()
        clock.advance(days: 8)
        photos.set(shirt.photo.url, .unreachable)
        await model.runWeeklyIfDue()
        #expect(model.weeklyFailure?.hasPrefix("Couldn't get all your photos.") == true)
        // The screen's own "Back up now" did not fail.
        #expect(model.full == .idle)
        #expect(model.copies.count == 1)
        #expect(model.summary?.needsAttention == false)

        clock.advance(days: 7)
        await model.runWeeklyIfDue()
        #expect(model.summary?.text == "Last full backup 15 days ago · weekly on")
        #expect(model.summary?.needsAttention == true)

        // Back in reach: it is made, and the failure is gone.
        photos.set(shirt.photo.url, .bytes(shirt.bytes))
        await model.runWeeklyIfDue()
        #expect(model.weeklyFailure == nil)
        #expect(model.copies.count == 1)
        #expect(model.summary?.text == "Last full backup today · weekly on")
        #expect(model.summary?.needsAttention == false)
    }

    @Test
    func `turning the weekly backup off forgets the password and keeps the backups`() async {
        let model = model()
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        model.turnOffWeekly()
        #expect(!model.weeklyIsOn)
        #expect(passwords.password(for: session.account ?? "") == nil)
        #expect(model.copies.count == 1)
        clock.advance(days: 30)
        await model.runWeeklyIfDue()
        #expect(fullCalls == 1)
        // Off, an old backup is the seller's choice, not a fault.
        #expect(model.summary?.needsAttention == false)
    }

    @Test
    func `changing the weekly password locks the next backup with the new one`() async throws {
        let model = model()
        #expect(model.turnOnWeekly(password: "the first password"))
        #expect(model.turnOnWeekly(password: "the second password"))
        await model.runWeeklyIfDue()
        let copy = try #require(model.copies.first)
        let zip = try ZipArchiveReader(url: copy.url)
        #expect(try zip.text(of: "Clients.csv", password: "the second password") == Sample.clientsSheet)
        #expect(throws: ZipFailure.wrongPassword) {
            try zip.text(of: "Clients.csv", password: "the first password")
        }
    }

    @Test
    func `a device that cannot keep the password leaves the weekly backup off, and says so`() async {
        let model = model(passwords: InMemoryBackupPasswordStore(saves: false))
        #expect(!model.turnOnWeekly(password: Sample.password))
        #expect(!model.weeklyIsOn)
        #expect(model.weeklyFailure == "This device couldn't keep the password, so the weekly backup is off.")
        // The backup itself is still made.
        #expect(await model.makeFull(password: Sample.password, keepsPassword: true))
        #expect(model.full.isReady)
        #expect(!model.weeklyIsOn)
    }
}

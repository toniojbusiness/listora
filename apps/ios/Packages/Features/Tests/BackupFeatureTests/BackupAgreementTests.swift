import APIClient
import Foundation
import Testing
@testable import BackupFeature

/// The clients' signed agreements in a backup: every page in the full, locked zip, read signed
/// in and never left on the device, and none in the small one.
struct BackupAgreementTests {
    private let scratch = Scratch()
    private let service = FakeBackupService()
    private let photos = FakePhotoSource()
    private let shirt1 = Sample.photo("Photos/Client 1/ZQ001/1.jpg", seed: 1)

    private var builder: BackupBuilder {
        BackupBuilder(
            service: service,
            photos: photos,
            stagingDirectory: scratch.folder("staging"),
            timeZone: { "America/New_York" },
            now: { Date(timeIntervalSince1970: 1_797_200_000) },
            freeSpace: { _ in 10_000_000_000 },
        )
    }

    private func buildFull() async throws(BackupFailure) -> BuiltBackup {
        try await builder.build(.full(password: Sample.password), into: scratch.folder("library"))
    }

    private var page1: (page: BackupAgreementPage, bytes: Data) {
        Sample.agreementPage("Agreements/Client 1/Page 1.jpg", seed: 41)
    }

    private var page2: (page: BackupAgreementPage, bytes: Data) {
        Sample.agreementPage("Agreements/Client 1/Page 2.pdf", seed: 42)
    }

    private func serveFullWithAgreement() {
        var contents = Sample.full(photos: [shirt1.photo])
        contents.agreementPages = [page1.page, page2.page]
        service.answer(.full, with: contents)
        photos.set(shirt1.photo.url, .bytes(shirt1.bytes))
        service.setAgreementPage(page1.page.pageID, .bytes(page1.bytes))
        service.setAgreementPage(page2.page.pageID, .bytes(page2.bytes))
    }

    @Test
    func `the full backup holds each page of the clients' signed agreements, locked like the rest`() async throws {
        serveFullWithAgreement()
        let built = try await buildFull()
        let zip = try ZipArchiveReader(url: built.url)
        #expect(zip.paths == [
            "Read me.txt",
            "Items.csv",
            "Clients.csv",
            "Photos/Client 1/ZQ001/1.jpg",
            "Agreements/Client 1/Page 1.jpg",
            "Agreements/Client 1/Page 2.pdf",
        ])
        let everyEntryIsLocked = zip.entries.allSatisfy(\.isEncrypted)
        #expect(everyEntryIsLocked)
        #expect(try zip.contents(of: page1.page.path, password: Sample.password) == page1.bytes)
        #expect(try zip.contents(of: page2.page.path, password: Sample.password) == page2.bytes)
        #expect(throws: ZipFailure.wrongPassword) {
            try zip.contents(of: page1.page.path, password: "wrong horse 9!")
        }
        #expect(service.agreementReads == [page1.page.pageID, page2.page.pageID])
        // A page is never on the device outside the locked zip: not staged, not left behind.
        #expect(scratch.files(in: "staging").isEmpty)
        #expect(scratch.files(in: "library") == ["Listora full backup 2026-12-13.zip"])
        let raw = try Data(contentsOf: built.url)
        #expect(raw.range(of: page1.bytes) == nil)
    }

    @Test
    func `the small backup never holds or reads a signed agreement, even if the server named one`() async throws {
        var contents = Sample.small()
        contents.agreementPages = [page1.page]
        service.answer(.small, with: contents)
        service.setAgreementPage(page1.page.pageID, .bytes(page1.bytes))
        let built = try await builder.build(.small, into: scratch.folder("out"))
        #expect(try ZipArchiveReader(url: built.url).paths == ["Read me.txt", "Items.csv"])
        #expect(service.agreementReads.isEmpty)
    }

    @Test
    func `an agreement page out of reach stops the backup and leaves no half-made file`() async {
        serveFullWithAgreement()
        service.setAgreementPage(page2.page.pageID, .unreachable)
        await #expect(throws: BackupFailure.agreementsUnreachable) {
            try await buildFull()
        }
        #expect(scratch.files(in: "library").isEmpty)
        #expect(BackupFailure.agreementsUnreachable.message.hasPrefix("Couldn't get your clients' signed agreements."))
    }

    @Test
    func `an agreement page removed meanwhile, or not the file named, is left out and the zip says which`(
    ) async throws {
        serveFullWithAgreement()
        service.setAgreementPage(page1.page.pageID, .gone)
        service.setAgreementPage(page2.page.pageID, .bytes(page2.bytes.dropLast(3)))
        let built = try await buildFull()
        let zip = try ZipArchiveReader(url: built.url)
        #expect(!zip.paths.contains(page1.page.path))
        #expect(!zip.paths.contains(page2.page.path))
        #expect(try zip.text(of: "Agreements left out.txt", password: Sample.password) ==
            "2 pages of signed agreements were removed while this backup was being made, so they are not in it:"
            + "\r\n\r\nAgreements/Client 1/Page 1.jpg\r\nAgreements/Client 1/Page 2.pdf\r\n")
    }
}

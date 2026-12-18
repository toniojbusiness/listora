import APIClient
import Foundation
import Synchronization
import Testing
@testable import BackupFeature

/// Making a backup on the device: the files from the server, the photos fetched and checked, and
/// the zip written whole, locked for the full one.
struct BackupBuilderTests {
    private let scratch = Scratch()
    private let service = FakeBackupService()
    private let photos = FakePhotoSource()
    private let shirt1 = Sample.photo("Photos/Client 1/ZQ001/1.jpg", seed: 1)
    private let shirt2 = Sample.photo("Photos/Client 1/ZQ001/2.jpg", seed: 2)
    private let jacket = Sample.photo("Photos/My own/Invented denim jacket d4e5f6/1.jpg", seed: 3)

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

    private func serveFull() {
        service.answer(.full, with: Sample.full(photos: [shirt1.photo, shirt2.photo, jacket.photo]))
        for sample in [shirt1, shirt2, jacket] {
            photos.set(sample.photo.url, .bytes(sample.bytes))
        }
    }

    private func buildFull() async throws(BackupFailure) -> BuiltBackup {
        try await builder.build(.full(password: Sample.password), into: scratch.folder("library"))
    }

    @Test
    func `the small backup is a plain zip of the server's files, asked for in the seller's time zone`() async throws {
        service.answer(.small, with: Sample.small())
        let built = try await builder.build(.small, into: scratch.folder("out"))
        #expect(built.url.lastPathComponent == "Listora records 2026-12-13.zip")
        #expect(built.kind == .small)
        #expect(built.photoCount == 0)
        #expect(service.calls.map(\.timeZone) == ["America/New_York"])
        #expect(service.calls.map(\.kind) == [.small])
        let zip = try ZipArchiveReader(url: built.url)
        #expect(zip.paths == ["Read me.txt", "Items.csv"])
        #expect(zip.entries.allSatisfy { !$0.isEncrypted })
        #expect(try zip.text(of: "Items.csv") == Sample.itemsSheet)
        #expect(built.byteCount == BackupBuilder.fileSize(at: built.url))
        #expect(photos.fetched.isEmpty)
    }

    @Test
    func `the full backup holds the sheets and every photo at its path, and opens only with the password`(
    ) async throws {
        serveFull()
        let built = try await buildFull()
        #expect(built.url.lastPathComponent == "Listora full backup 2026-12-13.zip")
        #expect(built.photoCount == 3)
        #expect(built.photosLeftOut == 0)
        let zip = try ZipArchiveReader(url: built.url)
        #expect(zip.paths == [
            "Read me.txt",
            "Items.csv",
            "Clients.csv",
            "Photos/Client 1/ZQ001/1.jpg",
            "Photos/Client 1/ZQ001/2.jpg",
            "Photos/My own/Invented denim jacket d4e5f6/1.jpg",
        ])
        let everyEntryIsLocked = zip.entries.allSatisfy(\.isEncrypted)
        #expect(everyEntryIsLocked)
        #expect(try zip.text(of: "Clients.csv", password: Sample.password) == Sample.clientsSheet)
        #expect(try zip.contents(of: "Photos/Client 1/ZQ001/2.jpg", password: Sample.password) == shirt2.bytes)
        #expect(try zip.contents(of: jacket.photo.path, password: Sample.password) == jacket.bytes)
        for path in zip.paths {
            #expect(throws: ZipFailure.wrongPassword) {
                try zip.contents(of: path, password: "wrong horse 9!")
            }
        }
    }

    @Test
    func `nothing about a client can be read in the locked file without the password`() async throws {
        serveFull()
        let raw = try await Data(contentsOf: buildFull().url)
        for personal in Sample.personal {
            #expect(raw.range(of: Data(personal.utf8)) == nil, "\(personal)")
        }
        #expect(raw.range(of: Data("Invented linen shirt".utf8)) == nil)
    }

    @Test
    func `reports its progress: the records, each photo, then the writing`() async throws {
        serveFull()
        let seen = ProgressLog()
        _ = try await builder.build(.full(password: Sample.password), into: scratch.folder("library")) { seen.add($0) }
        #expect(seen.all == [
            .reading,
            .photos(done: 0, total: 3),
            .photos(done: 1, total: 3),
            .photos(done: 2, total: 3),
            .photos(done: 3, total: 3),
            .writing,
        ])
    }

    @Test
    func `the photos are cleared from staging once the backup is made`() async throws {
        serveFull()
        _ = try await buildFull()
        #expect(scratch.files(in: "staging").isEmpty)
        #expect(scratch.files(in: "library") == ["Listora full backup 2026-12-13.zip"])
    }

    @Test
    func `a photo out of reach stops the backup, and the next try fetches only what is missing`() async throws {
        serveFull()
        photos.set(jacket.photo.url, .unreachable)
        await #expect(throws: BackupFailure.photosUnreachable) {
            try await buildFull()
        }
        // No half-made backup is left, and the photos that came are kept.
        #expect(scratch.files(in: "library").isEmpty)
        #expect(scratch.files(in: "staging").sorted() == [shirt1, shirt2].map { "\($0.photo.sha256).jpg" }.sorted())

        photos.set(jacket.photo.url, .bytes(jacket.bytes))
        let fetchedBefore = photos.fetched.count
        let built = try await buildFull()
        #expect(Array(photos.fetched.dropFirst(fetchedBefore)) == [jacket.photo.url])
        #expect(built.photoCount == 3)
        #expect(try ZipArchiveReader(url: built.url)
            .contents(of: jacket.photo.path, password: Sample.password) == jacket.bytes)
    }

    @Test
    func `a photo deleted meanwhile is left out, and the zip says which`() async throws {
        serveFull()
        photos.set(shirt2.photo.url, .gone)
        let built = try await buildFull()
        #expect(built.photoCount == 2)
        #expect(built.photosLeftOut == 1)
        let zip = try ZipArchiveReader(url: built.url)
        #expect(!zip.paths.contains(shirt2.photo.path))
        #expect(try zip.text(of: "Photos left out.txt", password: Sample.password) ==
            "1 photo was deleted while this backup was being made, so it is not in it:\r\n\r\n"
            + "Photos/Client 1/ZQ001/2.jpg\r\n")
    }

    @Test
    func `a download that is not the file the server named is left out, never put in`() async throws {
        serveFull()
        photos.set(shirt1.photo.url, .bytes(Sample.photoBytes(99)))
        photos.set(jacket.photo.url, .bytes(jacket.bytes.dropLast(10)))
        let built = try await buildFull()
        #expect(built.photoCount == 1)
        #expect(built.photosLeftOut == 2)
        #expect(try ZipArchiveReader(url: built.url).paths.filter { $0.hasSuffix(".jpg") } == [shirt2.photo.path])
    }

    @Test
    func `one image used by two items is fetched once and written at both paths`() async throws {
        let twin = BackupPhoto(
            path: "Photos/Client 2/OM001/1.jpg",
            url: shirt1.photo.url,
            byteSize: shirt1.photo.byteSize,
            sha256: shirt1.photo.sha256,
        )
        service.answer(.full, with: Sample.full(photos: [shirt1.photo, twin]))
        photos.set(shirt1.photo.url, .bytes(shirt1.bytes))
        let built = try await buildFull()
        let zip = try ZipArchiveReader(url: built.url)
        #expect(try zip.contents(of: twin.path, password: Sample.password) == shirt1.bytes)
        #expect(try zip.contents(of: shirt1.photo.path, password: Sample.password) == shirt1.bytes)
        #expect(built.photoCount == 2)
    }

    @Test
    func `stops before fetching anything when the device has too little room`() async {
        serveFull()
        var tight = builder
        tight.freeSpace = { _ in 1000 }
        await #expect {
            _ = try await tight.build(.full(password: Sample.password), into: scratch.folder("library"))
        } throws: { error in
            guard case let .noSpace(needed) = error as? BackupFailure else { return false }
            // The photos twice (staged, then in the zip), the sheets, and room to spare.
            return needed > 2 * 3 * 4096
        }
        #expect(photos.fetched.isEmpty)
        #expect(scratch.files(in: "library").isEmpty)
    }

    @Test
    func `a server that does not answer is the failure the seller reads`() async {
        service.fail(with: .networkUnavailable)
        await #expect(throws: BackupFailure.api(.networkUnavailable)) {
            try await builder.build(.small, into: scratch.folder("out"))
        }
        #expect(BackupFailure.api(.networkUnavailable).message == "Can't reach Listora. Check that you are online.")
        #expect(scratch.files(in: "out").isEmpty)
    }

    @Test
    func `a second backup of the day replaces the first`() async throws {
        serveFull()
        _ = try await buildFull()
        service.answer(.full, with: Sample.full(photos: [shirt1.photo]))
        let again = try await buildFull()
        #expect(scratch.files(in: "library") == ["Listora full backup 2026-12-13.zip"])
        #expect(try ZipArchiveReader(url: again.url).paths.filter { $0.hasSuffix(".jpg") } == [shirt1.photo.path])
    }

    @Test
    func `saves under the server's name without any folder, always as a zip`() {
        #expect(BackupBuilder.safeFileName("Listora records 2026-12-13.zip") == "Listora records 2026-12-13.zip")
        #expect(BackupBuilder.safeFileName("../../etc/passwd") == "passwd.zip")
        #expect(BackupBuilder.safeFileName("C:\\backups\\mine.ZIP") == "mine.ZIP")
        #expect(BackupBuilder.safeFileName(" .. ") == "Listora backup.zip")
        #expect(BackupBuilder.safeFileName("") == "Listora backup.zip")
    }

    @Test
    func `says each failure in a sentence`() {
        #expect(BackupFailure.photosUnreachable.message.hasPrefix("Couldn't get all your photos."))
        #expect(BackupFailure.noSpace(neededBytes: 2_000_000_000).message.contains("of free space on this device"))
        #expect(BackupFailure.file("disk").message == "The backup file couldn't be written on this device. Try again.")
    }
}

/// The progress a build reported, in order.
final class ProgressLog: Sendable {
    private let seen = Mutex<[BackupProgress]>([])

    var all: [BackupProgress] {
        seen.withLock { $0 }
    }

    func add(_ progress: BackupProgress) {
        seen.withLock { $0.append(progress) }
    }
}

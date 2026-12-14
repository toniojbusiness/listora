import APIClient
import Foundation
import Synchronization
@testable import BackupFeature

/// What a model test runs on: a fake server and photo source, a password store in memory, a
/// clock the test moves, who is signed in, and folders of its own.
@MainActor
final class BackupModelFixture {
    let scratch = Scratch()
    let service = FakeBackupService()
    let photos = FakePhotoSource()
    let passwords = InMemoryBackupPasswordStore()
    let clock = TestClock()
    let session = TestSession()
    let shirt = Sample.photo("Photos/Client 1/ZQ001/1.jpg", seed: 1)

    init() {
        service.answer(.small, with: Sample.small())
        photos.set(shirt.photo.url, .bytes(shirt.bytes))
        serveFull(day: "2026-12-13")
    }

    /// The server's full backup, named for the day as the server names it.
    func serveFull(day: String) {
        var contents = Sample.full(photos: [shirt.photo])
        contents.fileName = "Listora full backup \(day).zip"
        service.answer(.full, with: contents)
    }

    func dependencies(passwords store: (any BackupPasswordStore)? = nil) -> BackupDependencies {
        let service = service
        let photos = photos
        let clock = clock
        let session = session
        let scratch = scratch
        return BackupDependencies(
            account: { session.account },
            passwords: store ?? passwords,
            makeBuilder: { staging in
                BackupBuilder(
                    service: service,
                    photos: photos,
                    stagingDirectory: staging,
                    timeZone: { "America/New_York" },
                    now: { clock.now },
                    freeSpace: { _ in 10_000_000_000 },
                )
            },
            libraryDirectory: { scratch.folder("library-\($0)") },
            stagingDirectory: { scratch.folder("staging-\($0)") },
            smallDirectory: scratch.folder("small"),
            smallStagingDirectory: scratch.folder("small-staging"),
            now: { clock.now },
            calendar: Calendar(identifier: .gregorian),
        )
    }
}

/// A suite of model tests: each test reads the fixture's parts by their own names.
@MainActor
protocol BackupModelSuite {
    var fixture: BackupModelFixture { get }
}

extension BackupModelSuite {
    var scratch: Scratch {
        fixture.scratch
    }

    var service: FakeBackupService {
        fixture.service
    }

    var photos: FakePhotoSource {
        fixture.photos
    }

    var passwords: InMemoryBackupPasswordStore {
        fixture.passwords
    }

    var clock: TestClock {
        fixture.clock
    }

    var session: TestSession {
        fixture.session
    }

    var shirt: (photo: BackupPhoto, bytes: Data) {
        fixture.shirt
    }

    func model(passwords store: (any BackupPasswordStore)? = nil) -> BackupModel {
        BackupModel(dependencies: fixture.dependencies(passwords: store))
    }

    func serveFull(day: String) {
        fixture.serveFull(day: day)
    }

    /// How many times the full backup was asked of the server.
    var fullCalls: Int {
        service.calls.count { $0.kind == .full }
    }
}

extension BackupModel.Phase {
    var isReady: Bool {
        if case .ready = self {
            return true
        }
        return false
    }
}

/// The clock the model and its builder share.
final class TestClock: Sendable {
    private let time = Mutex(Date(timeIntervalSince1970: 1_797_200_000))

    var now: Date {
        time.withLock { $0 }
    }

    func advance(days: Double) {
        time.withLock { $0 = $0.addingTimeInterval(days * 86400) }
    }
}

/// Who is signed in.
@MainActor
final class TestSession {
    static let first = "first-person"
    var account: String? = TestSession.first
}

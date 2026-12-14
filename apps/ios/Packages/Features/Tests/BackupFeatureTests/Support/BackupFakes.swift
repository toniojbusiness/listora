import APIClient
import CryptoKit
import Foundation
import Synchronization
@testable import BackupFeature

/// The backups API as the builder sees it, in memory. Every client, item, and word is invented.
final class FakeBackupService: BackupService {
    private struct State {
        var contents: [BackupKind: BackupContents] = [:]
        var failure: APIFailure?
        var calls: [(kind: BackupKind, timeZone: String)] = []
        var agreementAnswers: [String: AgreementAnswer] = [:]
        var agreementReads: [String] = []
    }

    /// What a read of one page of a signed agreement answers.
    enum AgreementAnswer {
        case bytes(Data)
        case gone
        case unreachable
    }

    private let state = Mutex(State())

    var calls: [(kind: BackupKind, timeZone: String)] {
        state.withLock { $0.calls }
    }

    /// The id of every agreement page read, in order.
    var agreementReads: [String] {
        state.withLock { $0.agreementReads }
    }

    func setAgreementPage(_ pageID: String, _ answer: AgreementAnswer) {
        state.withLock { $0.agreementAnswers[pageID] = answer }
    }

    func agreementPage(_ page: BackupAgreementPage) async throws(APIFailure) -> Data? {
        let answer = state.withLock { state in
            state.agreementReads.append(page.pageID)
            return state.agreementAnswers[page.pageID] ?? .gone
        }
        switch answer {
        case let .bytes(data): return data
        case .gone: return nil
        case .unreachable: throw .networkUnavailable
        }
    }

    func answer(_ kind: BackupKind, with contents: BackupContents) {
        state.withLock { $0.contents[kind] = contents }
    }

    func fail(with failure: APIFailure?) {
        state.withLock { $0.failure = failure }
    }

    func contents(of kind: BackupKind, timeZone: String) async throws(APIFailure) -> BackupContents {
        let answer: Result<BackupContents, APIFailure> = state.withLock { state in
            state.calls.append((kind, timeZone))
            if let failure = state.failure {
                return .failure(failure)
            }
            return .success(state.contents[kind] ?? BackupContents(fileName: "Listora.zip", files: [], photos: []))
        }
        return try answer.get()
    }
}

/// Where photos are read from, in memory: each URL answers its bytes, is gone, or is out of reach.
final class FakePhotoSource: BackupPhotoSource {
    enum Answer {
        case bytes(Data)
        case gone
        case unreachable
    }

    private struct State {
        var answers: [URL: Answer] = [:]
        var fetched: [URL] = []
    }

    private let state = Mutex(State())

    /// Every URL asked for, in order.
    var fetched: [URL] {
        state.withLock { $0.fetched }
    }

    func set(_ url: URL, _ answer: Answer) {
        state.withLock { $0.answers[url] = answer }
    }

    func photo(at url: URL) async throws(PhotoUnreachable) -> Data? {
        let answer = state.withLock { state in
            state.fetched.append(url)
            return state.answers[url] ?? .gone
        }
        switch answer {
        case let .bytes(data): return data
        case .gone: return nil
        case .unreachable: throw PhotoUnreachable()
        }
    }
}

/// Invented records and photos for the tests.
enum Sample {
    static let password = "correct horse 9!"
    /// What says who a client is: none of it may show in a locked zip without the password.
    static let personal = ["Zelda Quimby", "zelda.quimby@example.com", "+1 (555) 010-0199"]

    static let itemsSheet = "\u{FEFF}Client,Code,Title\r\nClient 1,ZQ001,Invented linen shirt\r\n"
    static let clientsSheet = "\u{FEFF}Client,Client name,Email,Phone\r\n"
        + "Client 1,Zelda Quimby,zelda.quimby@example.com,'+1 (555) 010-0199\r\n"
    static let note = "Listora full backup\r\nMade on 2026-12-13 (America/New_York).\r\n"

    /// Bytes that stand in for a JPEG: `count` bytes that differ by `seed`.
    static func photoBytes(_ seed: Int, count: Int = 4096) -> Data {
        Data((0 ..< count).map { UInt8(truncatingIfNeeded: $0 &* 31 &+ seed &* 7) })
    }

    static func photo(_ path: String, seed: Int, count: Int = 4096) -> (photo: BackupPhoto, bytes: Data) {
        let bytes = photoBytes(seed, count: count)
        let sha256 = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let url = URL(string: "https://media.example.com/public/\(sha256.prefix(32))/listing.jpg") ?? URL(filePath: "/")
        return (BackupPhoto(path: path, url: url, byteSize: bytes.count, sha256: sha256), bytes)
    }

    /// A page of an invented client's signed agreement, with the bytes that stand in for its file.
    static func agreementPage(
        _ path: String,
        seed: Int,
        clientID: String = "019b1f2e-7c3a-7d4e-9f10-a1b2c3d4e5f6",
    ) -> (page: BackupAgreementPage, bytes: Data) {
        let bytes = photoBytes(seed, count: 2048)
        let sha256 = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let page = BackupAgreementPage(
            path: path,
            clientID: clientID,
            pageID: "019b1f2e-7c3a-7d4e-9f10-0000000000\(String(format: "%02d", seed))",
            byteSize: bytes.count,
            sha256: sha256,
        )
        return (page, bytes)
    }

    static func small() -> BackupContents {
        BackupContents(
            fileName: "Listora records 2026-12-13.zip",
            files: [
                BackupTextFile(name: "Read me.txt", content: "Listora records\r\n"),
                BackupTextFile(name: "Items.csv", content: itemsSheet),
            ],
            photos: [],
        )
    }

    static func full(photos: [BackupPhoto]) -> BackupContents {
        BackupContents(
            fileName: "Listora full backup 2026-12-13.zip",
            files: [
                BackupTextFile(name: "Read me.txt", content: note),
                BackupTextFile(name: "Items.csv", content: itemsSheet),
                BackupTextFile(name: "Clients.csv", content: clientsSheet),
            ],
            photos: photos,
        )
    }
}

/// A folder of its own for a test, deleted when the test lets go of it.
final class Scratch: Sendable {
    let directory: URL

    init() {
        directory = FileManager.default.temporaryDirectory
            .appending(path: "BackupFeatureTests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    deinit {
        try? FileManager.default.removeItem(at: directory)
    }

    func folder(_ name: String) -> URL {
        directory.appending(path: name, directoryHint: .isDirectory)
    }

    /// The names of the files in a folder of this scratch, sorted.
    func files(in name: String) -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: folder(name).path)) ?? []).sorted()
    }
}

import Core
import Foundation
import Testing
@testable import PackCheckFeature

/// A folder a test hands over, with no picker and no bookmark.
final class TestStickerFolder: StickerFolder, @unchecked Sendable {
    private let lock = NSLock()
    private var _url: URL?
    private var _problem: StickerFolderProblem?
    private var _refusesNext = false

    init(_ url: URL? = nil) {
        _url = url
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    /// What opening the folder fails with; nil opens it.
    var problem: StickerFolderProblem? {
        get { locked { _problem } }
        set { locked { _problem = newValue } }
    }

    /// The next folder chosen is refused, as when its permission cannot be kept.
    var refusesNext: Bool {
        get { locked { _refusesNext } }
        set { locked { _refusesNext = newValue } }
    }

    var name: String? {
        locked { _url?.lastPathComponent }
    }

    func choose(_ url: URL) throws {
        if locked({ defer { _refusesNext = false }; return _refusesNext }) {
            throw CocoaError(.fileReadNoPermission)
        }
        locked {
            _url = url
            _problem = nil
        }
    }

    func forget() {
        locked { _url = nil }
    }

    func open<Value>(_ body: (URL) throws -> Value) throws -> Value {
        if let problem {
            throw problem
        }
        guard let url = locked({ _url }) else {
            throw StickerFolderProblem.notChosen
        }
        return try body(url)
    }
}

/// What the one sticker maker was asked for and what it gave, and where it ran.
final class MakerLog: @unchecked Sendable {
    struct Call: Equatable {
        let stickers: [StickerRequest]
        let format: StickerFormat
        let pdf: Data
        let onMainThread: Bool
    }

    private let lock = NSLock()
    private var _calls: [Call] = []

    var calls: [Call] {
        lock.lock()
        defer { lock.unlock() }
        return _calls
    }

    /// ``StickerSheet``'s own PDF, noted on its way through.
    var make: @Sendable ([StickerRequest], StickerFormat) -> Data {
        { [self] stickers, format in
            let pdf = StickerSheet.pdf(stickers, format: format)
            lock.lock()
            defer { lock.unlock() }
            _calls.append(Call(stickers: stickers, format: format, pdf: pdf, onMainThread: Thread.isMainThread))
            return pdf
        }
    }
}

/// The links a test's model opened, and whether they open.
@MainActor
final class OpenedLinks {
    var links: [URL] = []
    var opens = true
}

/// How often a sticker's item was read, and what the read fails with.
actor Reads {
    /// How many reads were made. Not `count`: SwiftLint rewrites `count == 0` to `isEmpty`.
    private(set) var made = 0
    let failure: StickerSourceFailure?

    init(failure: StickerSourceFailure? = nil) {
        self.failure = failure
    }

    func note() {
        made += 1
    }
}

/// What the tests of saving a sticker share: a folder of their own to save into, settings of
/// their own, and the maker's log.
@MainActor
protocol StickerSaveFixture {
    var chosen: URL { get }
    var defaults: UserDefaults { get }
    var log: MakerLog { get }
}

extension StickerSaveFixture {
    /// A new folder to choose, made on disk.
    static func makeFolder() throws -> URL {
        let folder = URL.temporaryDirectory.appending(
            path: "Stickers-\(UUID().uuidString)",
            directoryHint: .isDirectory,
        )
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// Settings no other test shares.
    static func makeDefaults() throws -> UserDefaults {
        let suite = "StickerSaveTests-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    /// A client's item, in a bin.
    var tee: StickerRequest {
        StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "B-12", clientCode: "JR008")
    }

    func model(
        _ folder: any StickerFolder,
        picker: StickerSaveModel.FolderPicker = .system,
        opened: OpenedLinks = OpenedLinks(),
    ) -> StickerSaveModel {
        StickerSaveModel(folder: folder, defaults: defaults, picker: picker, make: log.make) { link in
            opened.links.append(link)
            return opened.opens
        }
    }

    func source(_ sticker: StickerRequest, reads: Reads = Reads()) -> StickerSource {
        StickerSource(id: sticker.sku, name: sticker.clientCode ?? "the tee") { () async throws(StickerSourceFailure) in
            await reads.note()
            if let failure = reads.failure {
                throw failure
            }
            return sticker
        }
    }

    func file(_ path: String) -> URL {
        chosen.appending(path: path, directoryHint: .notDirectory)
    }

    func bytes(_ path: String) throws -> Data {
        try Data(contentsOf: file(path))
    }
}

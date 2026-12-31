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

/// The reads of stickers' items: how many there were, how long each takes, and what they fail
/// with.
actor Reads {
    /// How many reads were made. Not `count`: SwiftLint rewrites `count == 0` to `isEmpty`.
    private(set) var made = 0
    private var failure: StickerSourceFailure?
    private let delay: Duration?

    init(failure: StickerSourceFailure? = nil, delay: Duration? = nil) {
        self.failure = failure
        self.delay = delay
    }

    /// The next reads fail with this, or with nil succeed again.
    func fail(with failure: StickerSourceFailure?) {
        self.failure = failure
    }

    /// One read: counted, as slow as scripted, and failing when scripted to.
    func read() async throws(StickerSourceFailure) {
        made += 1
        if let delay {
            try? await Task.sleep(for: delay)
        }
        if let failure {
            throw failure
        }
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
        printer: any LabelPrinter = ScriptedPrinter(),
        opened: OpenedLinks = OpenedLinks(),
    ) -> StickerSaveModel {
        StickerSaveModel(
            folder: folder,
            size: StickerSizeModel(service: UnavailableStickerSizes(), defaults: defaults),
            printer: printer,
            picker: picker,
            make: log.make,
        ) { link in
            opened.links.append(link)
            return opened.opens
        }
    }

    func source(_ sticker: StickerRequest, reads: Reads = Reads()) -> StickerSource {
        StickerSource(id: sticker.sku, name: sticker.clientCode ?? "the tee") { () async throws(StickerSourceFailure) in
            try await reads.read()
            return sticker
        }
    }

    /// An item by its client code (nil for the seller's own) and the number of its own Listora
    /// code: `sticker("JR008", 8)` is `AJ-000008`.
    func sticker(_ code: String?, _ number: Int, title: String = "Wool coat") -> StickerRequest {
        StickerRequest(sku: String(format: "AJ-%06d", number), title: title, locationCode: nil, clientCode: code)
    }

    /// Two clients' items and one of the seller's own, chosen in no order.
    var mixed: [StickerRequest] {
        [sticker("TW002", 12), sticker("JR010", 10), sticker(nil, 30), sticker("JR008", 8), sticker("TW001", 11)]
    }

    /// 2026-12-22, at noon where the tests run.
    var day: Date {
        Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 22, hour: 12)) ?? Date()
    }

    func bulk(
        _ stickers: [StickerRequest],
        in saving: StickerSaveModel,
        reads: Reads = Reads(),
    ) -> StickerBulkSaveModel {
        StickerBulkSaveModel(sources: stickers.map { source($0, reads: reads) }, saving: saving) { day }
    }

    func run(_ bulk: StickerBulkSaveModel) async {
        bulk.start()
        await bulk.wait()
    }

    func names(in folder: String) throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: file(folder).path).sorted()
    }

    func file(_ path: String) -> URL {
        chosen.appending(path: path, directoryHint: .notDirectory)
    }

    func bytes(_ path: String) throws -> Data {
        try Data(contentsOf: file(path))
    }
}

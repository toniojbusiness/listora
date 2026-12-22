import Core
import Foundation
import PDFKit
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

/// Saving an item's sticker as a file (docs/features/pack-check.md, "Saving a sticker as a
/// file").
@MainActor
struct StickerSaveTests {
    let chosen = URL.temporaryDirectory.appending(path: "Stickers-\(UUID().uuidString)", directoryHint: .isDirectory)
    let defaults: UserDefaults
    let log = MakerLog()

    init() throws {
        try FileManager.default.createDirectory(at: chosen, withIntermediateDirectories: true)
        let suite = "StickerSaveTests-\(UUID().uuidString)"
        defaults = try #require(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
    }

    private let tee = StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "B-12", clientCode: "JR008")

    private func model(
        _ folder: any StickerFolder,
        picker: StickerSaveModel.FolderPicker = .system,
        opened: OpenedLinks = OpenedLinks(),
    ) -> StickerSaveModel {
        StickerSaveModel(folder: folder, defaults: defaults, picker: picker, make: log.make) { link in
            opened.links.append(link)
            return opened.opens
        }
    }

    private func source(_ sticker: StickerRequest, reads: Reads = Reads()) -> StickerSource {
        StickerSource(id: sticker.sku, name: sticker.clientCode ?? "the tee") { () async throws(StickerSourceFailure) in
            await reads.note()
            if let failure = reads.failure {
                throw failure
            }
            return sticker
        }
    }

    private func file(_ path: String) -> URL {
        chosen.appending(path: path, directoryHint: .notDirectory)
    }

    private func bytes(_ path: String) throws -> Data {
        try Data(contentsOf: file(path))
    }

    // MARK: The file

    @Test(arguments: StickerFormat.allCases)
    func `the saved file is byte for byte the PDF Print sticker prints for that item and label size`(
        format: StickerFormat,
    ) async throws {
        defaults.set(format.rawValue, forKey: StickerFormat.storageKey)
        let model = model(TestStickerFolder(chosen))
        await model.save(source(tee))

        // The file holds exactly what the one maker gave, and the maker was asked for exactly what
        // the Print sticker screen asks it for: this item's sticker, once, in the chosen size.
        let saved = try bytes("Listora Stickers/JR/8.pdf")
        let call = try #require(log.calls.first)
        #expect(log.calls.count == 1)
        #expect(call.stickers == [tee])
        #expect(call.format == format)
        #expect(saved == call.pdf)

        // And that is what printing gives: the same pages, drawn the same, word for word.
        let printed = StickerSheet.pdf([tee], format: format)
        #expect(Self.withoutItsDate(saved) == Self.withoutItsDate(printed))
        let document = try #require(PDFDocument(data: saved))
        #expect(document.pageCount == 1)
        #expect(document.page(at: 0)?.bounds(for: .mediaBox).size == format.pageSize)
        // The whole client code is on the sticker; only the file's name is short.
        #expect(document.string?.contains("JR008") == true)
        #expect(document.string?.contains("Bin B-12") == true)
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8.pdf")) == "AJ-000184")
    }

    /// A PDF without the two things that differ between two PDFs of the same pages: the second it
    /// was made at, and the id the system gives each file.
    private static func withoutItsDate(_ pdf: Data) -> Data {
        // Latin-1 keeps every byte as one character, so the bytes come back as they were.
        var text = String(data: pdf, encoding: .isoLatin1) ?? ""
        for pattern in [#"/CreationDate \(D:[0-9Z'+-]*\)"#, #"/ModDate \(D:[0-9Z'+-]*\)"#, #"/ID \[[^\]]*\]"#] {
            text = text.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        return text.data(using: .isoLatin1) ?? Data()
    }

    @Test func `the sticker is made off the main thread`() async {
        await model(TestStickerFolder(chosen)).save(source(tee))
        #expect(log.calls.map(\.onMainThread) == [false])
    }

    // MARK: Names and folders

    @Test func `each client has its own folder, so the same number never meets`() async throws {
        let model = model(TestStickerFolder(chosen))
        let other = StickerRequest(sku: "AJ-000190", title: "Wool coat", locationCode: nil, clientCode: "TW008")
        await model.save(source(tee))
        await model.save(source(other))
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8.pdf")) == "AJ-000184")
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/TW/8.pdf")) == "AJ-000190")
        #expect(model.toast?.message == "Saved to Listora Stickers/TW/8.pdf")
        #expect(model.alert == nil)
    }

    @Test func `an item with no client code goes to My stock under its own Listora code`() async {
        let model = model(TestStickerFolder(chosen))
        await model.save(source(StickerRequest(sku: "AJ-000185", title: "Silk scarf", locationCode: nil)))
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/My stock/AJ-000185.pdf")) == "AJ-000185")
        #expect(model.toast?.message == "Saved to Listora Stickers/My stock/AJ-000185.pdf")
    }

    @Test func `saving the same item again replaces its own file`() async throws {
        let model = model(TestStickerFolder(chosen))
        await model.save(source(tee))
        // The item moved to another bin since.
        let moved = StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "C-03", clientCode: "JR008")
        await model.save(source(moved))
        let folder = try FileManager.default.contentsOfDirectory(atPath: chosen.appending(path: "Listora Stickers/JR").path)
        #expect(folder == ["8.pdf"])
        #expect(try PDFDocument(data: bytes("Listora Stickers/JR/8.pdf"))?.string?.contains("Bin C-03") == true)
        #expect(model.alert == nil)
        #expect(model.toast?.message == "Saved to Listora Stickers/JR/8.pdf")
    }

    @Test func `another item's sticker of the same name is never overwritten: this one is saved beside it, and she is told`()
        async throws
    {
        let model = model(TestStickerFolder(chosen))
        await model.save(source(tee))
        let first = try bytes("Listora Stickers/JR/8.pdf")
        // Another item that would land on the same name (the code moved to it, or another account's).
        let other = StickerRequest(sku: "AJ-000777", title: "Denim jacket", locationCode: nil, clientCode: "JR008")
        await model.save(source(other))

        #expect(try bytes("Listora Stickers/JR/8.pdf") == first)
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8 (2).pdf")) == "AJ-000777")
        guard case let .savedBeside(saved) = model.alert else {
            Issue.record("she was not told: \(String(describing: model.alert))")
            return
        }
        #expect(saved.path == "Listora Stickers/JR/8 (2).pdf")
        #expect(saved.fileName == "8 (2).pdf")

        // Each item's next save replaces its own file, whichever name it has.
        model.alert = nil
        await model.save(source(other))
        await model.save(source(tee))
        let folder = try FileManager.default.contentsOfDirectory(atPath: chosen.appending(path: "Listora Stickers/JR").path)
        #expect(folder.sorted() == ["8 (2).pdf", "8.pdf"])
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8.pdf")) == "AJ-000184")
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8 (2).pdf")) == "AJ-000777")
    }

    @Test func `a file of the same name that is no sticker is left as it is`() async throws {
        let folder = chosen.appending(path: "Listora Stickers/JR", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let hers = Data("her own notes".utf8)
        try hers.write(to: folder.appending(path: "8.pdf"))
        let model = model(TestStickerFolder(chosen))
        await model.save(source(tee))
        #expect(try bytes("Listora Stickers/JR/8.pdf") == hers)
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8 (2).pdf")) == "AJ-000184")
    }

    @Test func `a chosen folder already named Listora Stickers is the folder, not its parent`() async throws {
        let picked = chosen.appending(path: "Listora Stickers", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: picked, withIntermediateDirectories: true)
        await model(TestStickerFolder(picked)).save(source(tee))
        #expect(FileManager.default.fileExists(atPath: file("Listora Stickers/JR/8.pdf").path))
        #expect(!FileManager.default.fileExists(atPath: file("Listora Stickers/Listora Stickers").path))
    }

    @Test(arguments: StickerFormat.allCases)
    func `a saved sticker says whose it is in every label size`(format: StickerFormat) throws {
        let url = chosen.appending(path: "\(format.rawValue).pdf")
        try StickerSheet.pdf([tee], format: format).write(to: url)
        #expect(StickerFiles.itemCode(in: url) == "AJ-000184")
    }

    // MARK: The folder

    @Test func `the first save asks for the folder before anything is read or written, then saves there`() async throws {
        let folder = TestStickerFolder()
        let reads = Reads()
        let model = model(folder, picker: .scripted(chosen))
        #expect(model.folderName == nil)
        await model.save(source(tee, reads: reads))
        #expect(model.alert == .chooseFolder)
        #expect(await reads.count == 0)
        #expect(log.calls.isEmpty)

        // "Choose a folder", and the picker hands one over: the sticker that waited is saved.
        model.alert = nil
        await model.folderPicked(.success(chosen))
        #expect(model.folderName == chosen.lastPathComponent)
        #expect(await reads.count == 1)
        #expect(StickerFiles.itemCode(in: file("Listora Stickers/JR/8.pdf")) == "AJ-000184")
        #expect(model.toast?.message == "Saved to Listora Stickers/JR/8.pdf")

        // From then on there is no question.
        model.toast = nil
        await model.save(source(tee))
        #expect(model.alert == nil)
        #expect(model.toast?.message == "Saved to Listora Stickers/JR/8.pdf")
    }

    @Test func `closing the question or the picker saves nothing, and the next tap asks again`() async {
        let model = model(TestStickerFolder(), picker: .scripted(chosen))
        await model.save(source(tee))
        model.alert = nil
        model.cancelWaiting()
        await model.folderPicked(.failure(CocoaError(.userCancelled)))
        #expect(log.calls.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: file("Listora Stickers").path))
        await model.save(source(tee))
        #expect(model.alert == .chooseFolder)
    }

    @Test func `a folder that cannot be opened later offers the save menu with the name filled in, and the folder again`()
        async throws
    {
        let folder = TestStickerFolder(chosen)
        let model = model(folder)
        folder.problem = .unreachable
        await model.save(source(tee))

        guard case let .folderLost(export, reason) = model.alert, let export else {
            Issue.record("nothing was offered: \(String(describing: model.alert))")
            return
        }
        #expect(reason == nil)
        #expect(export.fileName == "8.pdf")
        #expect(export.pdf == log.calls.first?.pdf)
        #expect(model.toast == nil)

        // "Save 8.pdf yourself": the system's save menu gets the sticker under its name.
        model.alert = nil
        model.saveByHand(export)
        #expect(model.export == export)
        model.exportFinished(.success(chosen.appending(path: "8.pdf")), of: export)
        #expect(model.toast?.message == "Saved 8.pdf")
    }

    @Test func `choosing the folder again saves the sticker that could not be saved`() async {
        let folder = TestStickerFolder(chosen)
        let model = model(folder)
        folder.problem = .unreachable
        await model.save(source(tee))
        model.alert = nil
        let again = URL.temporaryDirectory.appending(path: "Stickers-again-\(UUID().uuidString)", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: again, withIntermediateDirectories: true)
        await model.folderPicked(.success(again))
        #expect(model.alert == nil)
        #expect(StickerFiles.itemCode(in: again.appending(path: "Listora Stickers/JR/8.pdf")) == "AJ-000184")
        #expect(model.toast?.message == "Saved to Listora Stickers/JR/8.pdf")
    }

    @Test func `a folder that refuses the file says the system's reason and offers the same two ways`() async throws {
        // A file where the client's folder should be: the folder cannot be made.
        let root = chosen.appending(path: "Listora Stickers", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try Data("in the way".utf8).write(to: root.appending(path: "JR"))
        let model = model(TestStickerFolder(chosen))
        await model.save(source(tee))
        guard case let .folderLost(export, reason) = model.alert else {
            Issue.record("the failure was silent: \(String(describing: model.alert))")
            return
        }
        #expect(export?.fileName == "8.pdf")
        #expect(reason?.isEmpty == false)
        #expect(model.toast == nil)
    }

    @Test func `a folder the app cannot keep is said, and nothing waits`() async {
        let folder = TestStickerFolder()
        let model = model(folder)
        await model.save(source(tee))
        model.alert = nil
        folder.refusesNext = true
        await model.folderPicked(.success(chosen))
        #expect(model.alert == .folderRefused)
        #expect(model.folderName == nil)
        #expect(log.calls.isEmpty)
    }

    @Test func `an item that cannot be read is said, and no file is made`() async {
        let reads = Reads(failure: StickerSourceFailure(message: "Check your connection and try again."))
        let model = model(TestStickerFolder(chosen))
        await model.save(source(tee, reads: reads))
        #expect(model.alert == .notSaved(
            "Listora couldn't read JR008 to make its sticker. Check your connection and try again.",
        ))
        #expect(log.calls.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: file("Listora Stickers").path))
    }

    // MARK: Show

    @Test func `Show opens Files at the client's folder, and says where to look when Files does not open`() async throws {
        let opened = OpenedLinks()
        let model = model(TestStickerFolder(chosen), opened: opened)
        await model.save(source(tee))
        let action = try #require(model.toast?.action)
        #expect(action.title == "Show")
        let saved = StickerFiles.Saved(place: StickerFilePlace(tee), copy: 1, url: file("Listora Stickers/JR/8.pdf"))
        model.show(saved)
        try await Self.until { !opened.links.isEmpty }
        let link = try #require(opened.links.first)
        #expect(link.scheme == "shareddocuments")
        #expect(link.path == chosen.appending(path: "Listora Stickers/JR").path)

        opened.opens = false
        model.toast = nil
        model.show(saved)
        try await Self.until { model.toast != nil }
        #expect(model.toast?.message == "Open the Files app and look in Listora Stickers/JR.")
    }

    private static func until(_ condition: @MainActor () -> Bool) async throws {
        for _ in 0 ..< 400 where !condition() {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(condition())
    }
}

/// The folder kept as a bookmark in the app's settings.
struct BookmarkedStickerFolderTests {
    let chosen = URL.temporaryDirectory.appending(path: "Bookmarked-\(UUID().uuidString)", directoryHint: .isDirectory)
    let defaults: UserDefaults

    init() throws {
        try FileManager.default.createDirectory(at: chosen, withIntermediateDirectories: true)
        let suite = "BookmarkedStickerFolderTests-\(UUID().uuidString)"
        defaults = try #require(UserDefaults(suiteName: suite))
        defaults.removePersistentDomain(forName: suite)
    }

    @Test func `no folder is chosen until one is, and it is remembered by the next launch`() throws {
        let folder = BookmarkedStickerFolder(defaults: defaults)
        #expect(folder.name == nil)
        #expect(throws: StickerFolderProblem.notChosen) { try folder.open { $0 } }

        try folder.choose(chosen)
        #expect(folder.name == chosen.lastPathComponent)
        // Another launch: a new object over the same settings.
        let next = BookmarkedStickerFolder(defaults: defaults)
        #expect(next.name == chosen.lastPathComponent)
        let opened = try next.open { $0 }
        #expect(opened.resolvingSymlinksInPath().path == chosen.resolvingSymlinksInPath().path)
    }

    @Test func `a folder that was deleted cannot be opened, which is said and not a crash`() throws {
        let folder = BookmarkedStickerFolder(defaults: defaults)
        try folder.choose(chosen)
        try FileManager.default.removeItem(at: chosen)
        #expect(throws: StickerFolderProblem.unreachable) { try folder.open { $0 } }
        // It is still the chosen folder, so Settings can say which one cannot be opened.
        #expect(folder.name != nil)
    }

    @Test func `forgetting the folder asks again the next time`() throws {
        let folder = BookmarkedStickerFolder(defaults: defaults)
        try folder.choose(chosen)
        folder.forget()
        #expect(folder.name == nil)
        #expect(throws: StickerFolderProblem.notChosen) { try folder.open { $0 } }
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
    private(set) var count = 0
    let failure: StickerSourceFailure?

    init(failure: StickerSourceFailure? = nil) {
        self.failure = failure
    }

    func note() {
        count += 1
    }
}

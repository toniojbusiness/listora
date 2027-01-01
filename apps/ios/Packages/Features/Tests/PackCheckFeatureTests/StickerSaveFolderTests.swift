import Core
import Foundation
import Testing
@testable import PackCheckFeature

/// Saving an item's sticker as a file (docs/features/pack-check.md, "Saving a sticker as a
/// file"): the folder the seller chose, and what she is asked and told.
@MainActor
struct StickerSaveFolderTests: StickerSaveFixture {
    let chosen: URL
    let defaults: UserDefaults
    let log = MakerLog()

    init() throws {
        chosen = try Self.makeFolder()
        defaults = try Self.makeDefaults()
    }

    @Test func `the first save asks for the folder before anything is read or written, then saves there`() async {
        let folder = TestStickerFolder()
        let reads = Reads()
        let model = model(folder, picker: .scripted(chosen))
        #expect(model.folderName == nil)
        await model.save(source(tee, reads: reads))
        #expect(model.alert == .chooseFolder)
        #expect(await reads.made == 0)
        #expect(log.calls.isEmpty)

        // "Choose a folder", and the picker hands one over: the sticker that waited is saved.
        model.alert = nil
        await model.folderPicked(.success(chosen))
        #expect(model.folderName == chosen.lastPathComponent)
        #expect(await reads.made == 1)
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

    @Test func `a folder that cannot be opened later offers the save menu with the name filled in, and to choose again`(
    )
        async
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
        let again = URL.temporaryDirectory.appending(
            path: "Stickers-again-\(UUID().uuidString)",
            directoryHint: .isDirectory,
        )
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

    @Test func `the Show button opens Files at the client's folder, and says where to look when Files does not open`(
    ) async throws {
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

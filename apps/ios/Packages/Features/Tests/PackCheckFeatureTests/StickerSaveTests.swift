import Core
import Foundation
import PDFKit
import Testing
@testable import PackCheckFeature

/// Saving an item's sticker as a file (docs/features/pack-check.md, "Saving a sticker as a
/// file"): what is in the file, and where it goes.
@MainActor
struct StickerSaveTests: StickerSaveFixture {
    let chosen: URL
    let defaults: UserDefaults
    let log = MakerLog()

    init() throws {
        chosen = try Self.makeFolder()
        defaults = try Self.makeDefaults()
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
        // Made in a later second than the saved one, always: the two dates differ every time, not
        // only when the clock happens to tick between them.
        try await Task.sleep(for: .seconds(1))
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
    /// was made at, and the id the system gives each file. A date is found by its value, not by the
    /// word before it: the system breaks a long line wherever it likes, also between the two.
    private static func withoutItsDate(_ pdf: Data) -> Data {
        // Latin-1 keeps every byte as one character, so the bytes come back as they were.
        var text = String(data: pdf, encoding: .isoLatin1) ?? ""
        for pattern in [#"\(D:[0-9Z'+-]*\)"#, #"/ID\s*\[[^\]]*\]"#] {
            text = text.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        return text.data(using: .isoLatin1) ?? Data()
    }

    @Test func `a PDF's date is left out of the comparison wherever the system breaks the line`() {
        let oneLine = "<< /CreationDate (D:20270101005218Z00'00') /ModDate (D:20270101005218Z00'00') >>"
        let broken = "<< /CreationDate\n(D:20270101005219Z00'00') /ModDate\n(D:20270101005219Z00'00') >>"
        #expect(Self.withoutItsDate(Data(oneLine.utf8)) == Data("<< /CreationDate  /ModDate  >>".utf8))
        #expect(Self.withoutItsDate(Data(broken.utf8)) == Data("<< /CreationDate\n /ModDate\n >>".utf8))
    }

    @Test func `the sticker is made off the main thread`() async {
        await model(TestStickerFolder(chosen)).save(source(tee))
        #expect(log.calls.map(\.onMainThread) == [false])
    }

    // MARK: Names and folders

    @Test func `each client has its own folder, so the same number never meets`() async {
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
        let folder = try FileManager.default
            .contentsOfDirectory(atPath: chosen.appending(path: "Listora Stickers/JR").path)
        #expect(folder == ["8.pdf"])
        #expect(try PDFDocument(data: bytes("Listora Stickers/JR/8.pdf"))?.string?.contains("Bin C-03") == true)
        #expect(model.alert == nil)
        #expect(model.toast?.message == "Saved to Listora Stickers/JR/8.pdf")
    }

    @Test func `another item's sticker of the same name is never overwritten: this one goes beside it, and she is told`(
    )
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
        let folder = try FileManager.default
            .contentsOfDirectory(atPath: chosen.appending(path: "Listora Stickers/JR").path)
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
}

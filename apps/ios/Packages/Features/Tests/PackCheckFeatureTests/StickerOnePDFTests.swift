import Core
import Foundation
import PDFKit
import Testing
@testable import PackCheckFeature

/// Many stickers in one PDF to print (docs/features/pack-check.md, "Saving many stickers").
@MainActor
struct StickerOnePDFTests: StickerSaveFixture {
    let chosen: URL
    let defaults: UserDefaults
    let log = MakerLog()

    init() throws {
        chosen = try Self.makeFolder()
        defaults = try Self.makeDefaults()
    }

    @Test func `one PDF holds them all in code order, client by client, a page each on a roll`() async throws {
        let saving = model(TestStickerFolder(chosen))
        let bulk = bulk(mixed, in: saving)
        bulk.kind = .onePDF
        await run(bulk)

        // Named for what it holds and the day, in Listora Stickers itself; no file per sticker.
        let name = "5 stickers - JR, TW, My stock - 2026-12-22.pdf"
        #expect(bulk.phase == .finished)
        #expect(try names(in: "Listora Stickers") == [name])
        #expect(bulk.combined?.count == 5)
        #expect(bulk.combined?.path == "Listora Stickers/\(name)")
        #expect(bulk.summary == "Saved 5 stickers in one PDF: Listora Stickers/\(name)")
        #expect(bulk.remaining.isEmpty)

        // One call of the one maker, with the stickers in code order, off the main thread.
        let call = try #require(log.calls.first)
        #expect(log.calls.count == 1)
        #expect(!call.onMainThread)
        #expect(call.stickers.map(\.clientCode) == ["JR008", "JR010", "TW001", "TW002", nil])
        #expect(try bytes("Listora Stickers/\(name)") == call.pdf)
        let document = try #require(PDFDocument(url: file("Listora Stickers/\(name)")))
        #expect(document.pageCount == 5)
        #expect(document.page(at: 0)?.string?.contains("JR008") == true)
        #expect(document.page(at: 3)?.string?.contains("TW002") == true)
    }

    /// What was sent to the printer.
    @MainActor
    final class Prints: LabelPrinter {
        private(set) var jobs: [(pdf: Data, name: String)] = []
        var goesThrough = true

        func print(_ pdf: Data, jobName: String) async -> Bool {
            jobs.append((pdf, jobName))
            return goesThrough
        }
    }

    @Test func `printing from its summary prints the file just saved, and says so only once it is sent`() async throws {
        let prints = Prints()
        let saving = model(TestStickerFolder(chosen), printer: prints)
        let bulk = bulk(mixed, in: saving)
        await bulk.printCombined()
        #expect(prints.jobs.isEmpty, "nothing to print before it is made")
        bulk.kind = .onePDF
        await run(bulk)

        // The print sheet was closed without printing.
        prints.goesThrough = false
        await bulk.printCombined()
        #expect(!bulk.isPrinted)
        prints.goesThrough = true
        await bulk.printCombined()
        #expect(bulk.isPrinted)
        let name = "5 stickers - JR, TW, My stock - 2026-12-22.pdf"
        #expect(prints.jobs.map(\.name) == [name, name])
        #expect(try prints.jobs.last?.pdf == bytes("Listora Stickers/\(name)"))
        #expect(log.calls.count == 1, "printed as it was saved, not made again")
    }

    @Test func `on the letter sheet one PDF fills pages of 30`() async throws {
        defaults.set(StickerFormat.sheet30.rawValue, forKey: StickerFormat.storageKey)
        let saving = model(TestStickerFolder(chosen))
        let bulk = bulk((1 ... 31).map { sticker(String(format: "JR%03d", $0), $0) }, in: saving)
        bulk.kind = .onePDF
        await run(bulk)
        let name = "31 stickers - JR - 2026-12-22.pdf"
        let document = try #require(PDFDocument(url: file("Listora Stickers/\(name)")))
        #expect(document.pageCount == 2)
        #expect(document.page(at: 0)?.bounds(for: .mediaBox).size == StickerFormat.sheet30.pageSize)
        #expect(document.page(at: 0)?.string?.contains("JR030") == true)
        #expect(document.page(at: 1)?.string?.contains("JR031") == true)
        #expect(log.calls.first?.format == .sheet30)
    }

    @Test func `a second PDF of the same name on the same day never replaces the first`() async throws {
        let saving = model(TestStickerFolder(chosen))
        let first = bulk(mixed, in: saving)
        first.kind = .onePDF
        await run(first)
        let second = bulk(mixed, in: saving)
        second.kind = .onePDF
        await run(second)
        #expect(try names(in: "Listora Stickers") == [
            "5 stickers - JR, TW, My stock - 2026-12-22 (2).pdf",
            "5 stickers - JR, TW, My stock - 2026-12-22.pdf",
        ])
        #expect(second.combined?.path == "Listora Stickers/5 stickers - JR, TW, My stock - 2026-12-22 (2).pdf")
    }

    @Test func `one PDF says which items it could not read, holds the others, and Try again makes it whole`() async {
        let saving = model(TestStickerFolder(chosen))
        let broken = Reads(failure: StickerSourceFailure(message: "Item not found."))
        let sources = [source(sticker("JR008", 8)), source(sticker("JR009", 9), reads: broken)]
        let bulk = StickerBulkSaveModel(sources: sources, saving: saving) { day }
        bulk.kind = .onePDF
        await run(bulk)
        #expect(bulk.combined?.count == 1)
        #expect(bulk.failures == [.init(id: "AJ-000009", name: "JR009", reason: "Item not found.")])
        #expect(bulk.remaining.count == 2)

        await broken.fail(with: nil)
        await run(bulk)
        #expect(bulk.failures.isEmpty)
        #expect(bulk.combined?.count == 2)
        #expect(bulk.combined?.path == "Listora Stickers/2 stickers - JR - 2026-12-22.pdf")
        #expect(bulk.remaining.isEmpty)
    }

    @Test func `one PDF that the folder cannot take is offered to the save menu under its name`() async {
        let folder = TestStickerFolder(chosen)
        let saving = model(folder)
        folder.problem = .unreachable
        let bulk = bulk(mixed, in: saving)
        bulk.kind = .onePDF
        await run(bulk)
        guard case let .folderLost(export, _) = saving.alert, let export else {
            Issue.record("nothing was offered: \(String(describing: saving.alert))")
            return
        }
        #expect(export.fileName == "5 stickers - JR, TW, My stock - 2026-12-22.pdf")
        #expect(export.pdf == log.calls.first?.pdf)
        #expect(bulk.phase == .choosing)
    }
}

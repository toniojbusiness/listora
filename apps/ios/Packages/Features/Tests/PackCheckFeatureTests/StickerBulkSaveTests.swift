import Core
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import Testing
@testable import PackCheckFeature

/// Many stickers saved in one action (docs/features/pack-check.md, "Saving many stickers").
@MainActor
struct StickerBulkSaveTests: StickerSaveFixture {
    let chosen: URL
    let defaults: UserDefaults
    let log = MakerLog()

    init() throws {
        chosen = try Self.makeFolder()
        defaults = try Self.makeDefaults()
    }

    // MARK: A file each

    @Test func `one action saves every sticker in its client's folder, and one sentence says how many where`(
    ) async throws {
        let saving = model(TestStickerFolder(chosen))
        let bulk = bulk(mixed, in: saving)
        #expect(bulk.kind == .files)
        #expect(bulk.phase == .choosing)
        await run(bulk)

        #expect(bulk.phase == .finished)
        #expect(try names(in: "Listora Stickers") == ["JR", "My stock", "TW"])
        #expect(try names(in: "Listora Stickers/JR") == ["10.pdf", "8.pdf"])
        #expect(try names(in: "Listora Stickers/TW") == ["1.pdf", "2.pdf"])
        #expect(try names(in: "Listora Stickers/My stock") == ["AJ-000030.pdf"])
        #expect(bulk.summary == "Saved 5 stickers: 2 in JR, 2 in TW, 1 in My stock.")
        #expect(bulk.failures.isEmpty)
        #expect(bulk.savedBeside.isEmpty)
        #expect(bulk.remaining.isEmpty)
        #expect(saving.alert == nil)

        // Each file is the one maker's PDF for that item alone, made off the main thread.
        #expect(log.calls.count == 5)
        #expect(log.calls.allSatisfy { !$0.onMainThread })
        for call in log.calls {
            let sticker = try #require(call.stickers.first)
            #expect(call.stickers.count == 1)
            #expect(try bytes(StickerFilePlace(sticker).path()) == call.pdf)
        }
    }

    @Test func `a sticker that cannot be read is named with why, the others are saved, and Try again saves it`(
    ) async throws {
        let saving = model(TestStickerFolder(chosen))
        let broken = Reads(failure: StickerSourceFailure(message: "Check your connection and try again."))
        let sources = [
            source(sticker("JR008", 8)),
            source(sticker("JR009", 9), reads: broken),
            source(sticker("TW001", 11)),
        ]
        let bulk = StickerBulkSaveModel(sources: sources, saving: saving) { day }
        await run(bulk)

        #expect(bulk.phase == .finished)
        #expect(bulk.summary == "Saved 2 stickers: 1 in JR, 1 in TW.")
        #expect(bulk.failures == [.init(
            id: "AJ-000009",
            name: "JR009",
            reason: "Check your connection and try again.",
        )])
        #expect(bulk.remaining.map(\.id) == ["AJ-000009"])
        #expect(bulk.notReached == 0)

        // Try again is for the one that failed, and reads no other again.
        await broken.fail(with: nil)
        await run(bulk)
        #expect(bulk.failures.isEmpty)
        #expect(bulk.remaining.isEmpty)
        #expect(bulk.summary == "Saved 3 stickers: 2 in JR, 1 in TW.")
        #expect(log.calls.count == 3)
        #expect(try names(in: "Listora Stickers/JR") == ["8.pdf", "9.pdf"])
    }

    @Test func `a file of the same name that is another item's is kept, and the summary names the one saved beside it`()
        async throws
    {
        let saving = model(TestStickerFolder(chosen))
        await saving.save(source(sticker("JR008", 777)))
        let first = try bytes("Listora Stickers/JR/8.pdf")
        let bulk = bulk([sticker("JR008", 8), sticker("JR009", 9)], in: saving)
        await run(bulk)
        #expect(try bytes("Listora Stickers/JR/8.pdf") == first)
        #expect(bulk.savedBeside.map(\.path) == ["Listora Stickers/JR/8 (2).pdf"])
        #expect(bulk.summary == "Saved 2 stickers in JR.")
        // Told in the summary, not in an alert over it.
        #expect(saving.alert == nil)
    }

    @Test func `the first save asks for the folder once, then saves them all`() async {
        let saving = model(TestStickerFolder(), picker: .scripted(chosen))
        let bulk = bulk(mixed, in: saving)
        bulk.start()
        #expect(saving.alert == .chooseFolder)
        #expect(bulk.phase == .choosing)
        #expect(log.calls.isEmpty)

        saving.alert = nil
        await saving.folderPicked(.success(chosen))
        await bulk.wait()
        #expect(bulk.phase == .finished)
        #expect(bulk.summary == "Saved 5 stickers: 2 in JR, 2 in TW, 1 in My stock.")
    }

    @Test func `a folder that cannot be opened stops the run and says so once; choosing it again saves them all`(
    ) async throws {
        let folder = TestStickerFolder(chosen)
        let saving = model(folder)
        folder.problem = .unreachable
        let bulk = bulk(mixed, in: saving)
        await run(bulk)

        // One alert, no list of five failures, and the choice is back.
        #expect(saving.alert == .folderLost(nil, reason: nil))
        #expect(bulk.phase == .choosing)
        #expect(bulk.failures.isEmpty)
        #expect(bulk.saved.isEmpty)
        #expect(bulk.remaining.count == 5)

        saving.alert = nil
        let again = try Self.makeFolder()
        await saving.folderPicked(.success(again))
        await bulk.wait()
        #expect(bulk.phase == .finished)
        #expect(bulk.saved.count == 5)
        #expect(FileManager.default.fileExists(atPath: again.appending(path: "Listora Stickers/JR/8.pdf").path))
    }

    @Test func `stopping keeps what is saved, starts no other, and the rest are not failures`() async throws {
        let saving = model(TestStickerFolder(chosen))
        let slow = Reads(delay: .milliseconds(40))
        let stickers = (1 ... 24).map { sticker(String(format: "JR%03d", $0), $0) }
        let bulk = bulk(stickers, in: saving, reads: slow)
        bulk.start()
        #expect(bulk.phase == .running)
        for _ in 0 ..< 400 where bulk.done < 4 {
            try await Task.sleep(for: .milliseconds(5))
        }
        bulk.stop()
        await bulk.wait()

        #expect(bulk.phase == .finished)
        #expect(bulk.wasStopped)
        #expect((4 ..< 24).contains(bulk.saved.count), "saved \(bulk.saved.count)")
        #expect(bulk.failures.isEmpty)
        #expect(bulk.notReached == 24 - bulk.saved.count)
        #expect(try names(in: "Listora Stickers/JR").count == bulk.saved.count)

        // Try again saves the ones that were not reached.
        await run(bulk)
        #expect(bulk.saved.count == 24)
        #expect(bulk.notReached == 0)
        #expect(bulk.summary == "Saved 24 stickers in JR.")
    }

    @Test func `saving many through the app's model opens the sheet's model, and nothing for no items`() {
        let saving = model(TestStickerFolder(chosen))
        saving.saveAll([])
        #expect(saving.bulk == nil)
        saving.saveAll(mixed.map { source($0) })
        #expect(saving.bulk?.total == 5)
        #expect(saving.bulk?.phase == .choosing)
    }

    // MARK: Several hundred

    @Test func `the one drawing context draws a QR code pixel for pixel as a context of its own did`() throws {
        // What `StickerSheet.qrImage` did before it kept one context: a new one for each code.
        let side: CGFloat = 78
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(tee.code.utf8)
        filter.correctionLevel = "M"
        let output = try #require(filter.outputImage)
        let scale = max(1, (side * 4 / output.extent.width).rounded(.down))
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let before = try #require(CIContext().createCGImage(scaled, from: scaled.extent))

        let now = try #require(StickerSheet.qrImage(tee.code, side: side)?.cgImage)
        #expect(now.width == before.width)
        #expect(now.height == before.height)
        let pixels = try #require(now.dataProvider?.data as Data?)
        #expect(pixels == before.dataProvider?.data as Data?)
        #expect(!pixels.isEmpty)
    }

    @Test func `three hundred stickers are saved off the main thread, and how long it takes is told`() async throws {
        let saving = model(TestStickerFolder(chosen))
        let stickers = (1 ... 300).map { number in
            sticker(String(format: "%@%03d", ["JR", "TW", "AB"][number % 3], number), number, title: "Item \(number)")
        }
        let clock = ContinuousClock()

        // A file each.
        let files = bulk(stickers, in: saving)
        let filesTook = await clock.measure { await run(files) }
        #expect(files.saved.count == 300)
        #expect(files.failures.isEmpty)
        #expect(files.summary == "Saved 300 stickers: 100 in AB, 100 in JR, 100 in TW.")
        #expect(log.calls.count == 300)
        #expect(log.calls.allSatisfy { !$0.onMainThread })

        // The same again: each item's own file is read, found to be its own, and replaced.
        let again = bulk(stickers, in: saving)
        let againTook = await clock.measure { await run(again) }
        #expect(again.saved.count == 300)
        #expect(again.savedBeside.isEmpty)
        #expect(try names(in: "Listora Stickers/JR").count == 100)

        // One PDF of all 300.
        let onePDF = bulk(stickers, in: saving)
        onePDF.kind = .onePDF
        let pdfTook = await clock.measure { await run(onePDF) }
        #expect(onePDF.combined?.count == 300)

        print("STICKERS-300 a file each: \(filesTook), saved again over their own: \(againTook), one PDF: \(pdfTook)")
        // Generous for a busy simulator; a real run is far under it.
        #expect(filesTook < .seconds(180))
        #expect(againTook < .seconds(180))
        #expect(pdfTook < .seconds(180))
    }
}

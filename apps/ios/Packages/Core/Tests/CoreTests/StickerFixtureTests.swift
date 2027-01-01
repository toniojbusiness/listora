import Core
import Foundation
import Testing

/// The one statement of the item sticker and of where its saved file goes
/// (`packages/shared/fixtures/stickers.json`), read from the checkout: the website's maker is
/// tested against the same file (`apps/web/src/features/items/stickers/stickers.test.ts`), so
/// the app's sticker and the website's cannot drift apart.
struct StickerFixture: Decodable {
    struct Size: Decodable, Equatable {
        let width: Double
        let height: Double
    }

    struct Point: Decodable, Equatable {
        let x: Double
        let y: Double
    }

    struct Format: Decodable {
        let id: String
        let name: String
        let sticker: Size
        let page: Size
        let perPage: Int
        let columns: Int?
        let origin: Point?
        let pitch: Size?
    }

    struct Sticker: Decodable, Sendable, CustomTestStringConvertible {
        let note: String
        let sku: String
        let clientCode: String?
        let bin: String?
        let title: String?
        let qr: String
        let words: [String]
        let never: [String]
        let webFile: String
        var testDescription: String {
            note
        }
    }

    struct Folders: Decodable {
        let root: String
        let ownStock: String
        let otherCodes: String
    }

    struct File: Decodable, Sendable, CustomTestStringConvertible {
        let clientCode: String?
        let sku: String
        let folder: String
        let file: String
        var testDescription: String {
            "\(clientCode ?? "no code") \(sku)"
        }
    }

    struct SecondCopy: Decodable {
        let clientCode: String
        let sku: String
        let copy: Int
        let file: String
    }

    struct Coded: Decodable {
        let clientCode: String?
        let sku: String
    }

    struct CodeOrder: Decodable {
        let given: [Coded]
        let ordered: [String]
    }

    struct Batch: Decodable, Sendable, CustomTestStringConvertible {
        let note: String
        let codes: [String?]
        let sentence: String
        let day: String
        let combined: String
        var testDescription: String {
            note
        }
    }

    let formats: [Format]
    let defaultFormat: String
    let stickers: [Sticker]
    let folders: Folders
    let files: [File]
    let secondCopy: SecondCopy
    let codeOrder: CodeOrder
    let batches: [Batch]

    /// `packages/shared/fixtures`, from a test file `levels` folders under the repository's root.
    static func folder(from file: String = #filePath, levels: Int = 6) -> URL {
        var url = URL(filePath: file)
        for _ in 0 ... levels {
            url.deleteLastPathComponent()
        }
        return url.appending(path: "packages/shared/fixtures", directoryHint: .isDirectory)
    }

    static func load(from folder: URL = StickerFixture.folder()) throws -> StickerFixture {
        try JSONDecoder().decode(StickerFixture.self, from: Data(contentsOf: folder.appending(path: "stickers.json")))
    }

    /// Empty when the file cannot be read, so the tests that take their cases from it fail in
    /// `the statement is there` and not at launch.
    static let shared = try? load()
}

struct StickerFixtureTests {
    @Test func `the statement is there, with its cases`() throws {
        let fixture = try StickerFixture.load()
        #expect(fixture.formats.count == 3)
        #expect(fixture.stickers.count >= 2)
        #expect(fixture.files.count >= 10)
        #expect(fixture.batches.count >= 4)
    }

    @Test func `the folders are the statement's`() throws {
        let folders = try StickerFixture.load().folders
        #expect(StickerFilePlace.rootFolder == folders.root)
        #expect(StickerFilePlace.ownStockFolder == folders.ownStock)
        #expect(StickerFilePlace.otherCodesFolder == folders.otherCodes)
    }

    @Test(arguments: StickerFixture.shared?.stickers ?? [])
    func `a sticker's QR code holds what the statement says`(sticker: StickerFixture.Sticker) {
        let request = StickerRequest(
            sku: sticker.sku,
            title: sticker.title,
            locationCode: sticker.bin,
            clientCode: sticker.clientCode,
        )
        #expect(request.code == sticker.qr)
        #expect(request.printedCode == sticker.clientCode)
    }

    @Test(arguments: StickerFixture.shared?.files ?? [])
    func `a saved sticker goes where the statement says`(file: StickerFixture.File) throws {
        let folders = try StickerFixture.load().folders
        let place = StickerFilePlace(clientCode: file.clientCode, sku: file.sku)
        #expect(place.folder == file.folder)
        #expect(place.fileName() == file.file)
        #expect(place.path() == "\(folders.root)/\(file.folder)/\(file.file)")
    }

    @Test func `a second file of one name is named as the statement says`() throws {
        let second = try StickerFixture.load().secondCopy
        let place = StickerFilePlace(clientCode: second.clientCode, sku: second.sku)
        #expect(place.fileName(copy: second.copy) == second.file)
    }

    @Test func `code order is the statement's`() throws {
        let order = try StickerFixture.load().codeOrder
        let ordered = order.given
            .map { StickerFilePlace(clientCode: $0.clientCode, sku: $0.sku) }
            .sorted(by: StickerFilePlace.inCodeOrder)
            .map { $0.path() }
        #expect(ordered == order.ordered)
    }

    @Test(arguments: StickerFixture.shared?.batches ?? [])
    func `many stickers are worded and one PDF of them named as the statement says`(
        batch: StickerFixture.Batch,
    ) throws {
        let places = batch.codes.enumerated().map { index, code in
            StickerFilePlace(clientCode: code, sku: String(format: "AJ-%06d", index + 1))
        }
        let summary = StickerBatchSummary(places)
        #expect(summary.sentence == batch.sentence)
        // The day is the seller's own: noon of it, on her calendar.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
        let parts = batch.day.split(separator: "-").compactMap { Int($0) }
        let day = try #require(calendar.date(from: DateComponents(
            year: parts[0], month: parts[1], day: parts[2], hour: 12,
        )))
        #expect(summary.fileName(on: day, calendar: calendar) == batch.combined)
    }
}

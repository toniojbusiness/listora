import Core
import CoreImage
import Foundation
import PDFKit
import Testing
@testable import PackCheckFeature

/// The parts of the one statement of the item sticker (`packages/shared/fixtures/stickers.json`)
/// that the app's maker is held to here; the website's maker is held to the same file by its
/// own tests, and the PDFs it made are kept beside it (`stickers/web-*.pdf`).
private struct LabelStatement: Decodable {
    struct Size: Decodable {
        let width: Double
        let height: Double
    }

    struct Point: Decodable {
        let x: Double
        let y: Double
    }

    struct Format: Decodable {
        let id: String
        let name: String
        let sticker: Size
        let page: Size
        let perPage: Int
        let origin: Point?
        let pitch: Size?
    }

    struct Sticker: Decodable {
        let note: String
        let sku: String
        let clientCode: String?
        let bin: String?
        let title: String?
        let qr: String
        let words: [String]
        let never: [String]
        let webFile: String

        var request: StickerRequest {
            StickerRequest(sku: sku, title: title, locationCode: bin, clientCode: clientCode)
        }
    }

    let formats: [Format]
    let defaultFormat: String
    let stickers: [Sticker]

    /// `packages/shared/fixtures` in the checkout: simulator tests can read the Mac's files.
    static let folder: URL = {
        var url = URL(filePath: #filePath)
        // The file, PackCheckFeatureTests, Tests, Features, Packages, ios, apps.
        for _ in 0 ..< 7 {
            url.deleteLastPathComponent()
        }
        return url.appending(path: "packages/shared/fixtures", directoryHint: .isDirectory)
    }()

    static func load() throws -> LabelStatement {
        try JSONDecoder().decode(LabelStatement.self, from: Data(contentsOf: folder.appending(path: "stickers.json")))
    }

    /// The PDF the website's maker made of `sticker` in `format`.
    static func webFile(of sticker: Sticker, in format: StickerFormat) -> URL {
        folder.appending(path: "\(sticker.webFile)-\(format.rawValue).pdf")
    }
}

/// Where a sticker's QR code sits on its page, in points from the page's top left corner.
private func qrFrame(in file: URL) -> CGRect? {
    guard let page = CGPDFDocument(file as CFURL)?.page(at: 1) else { return nil }
    let box = page.getBoxRect(.mediaBox)
    let scale = min(4, 2600 / max(box.width, box.height))
    guard let context = CGContext(
        data: nil,
        width: Int((box.width * scale).rounded(.up)),
        height: Int((box.height * scale).rounded(.up)),
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue,
    ) else { return nil }
    context.setFillColor(gray: 1, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
    context.scaleBy(x: scale, y: scale)
    context.drawPDFPage(page)
    guard let image = context.makeImage(),
          let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: nil),
          let found = detector.features(in: CIImage(cgImage: image)).first
    else { return nil }
    // The picture's origin is its bottom left corner; the sticker's is its top left.
    let bounds = found.bounds
    return CGRect(
        x: bounds.minX / scale,
        y: box.height - bounds.maxY / scale,
        width: bounds.width / scale,
        height: bounds.height / scale,
    )
}

/// Where a word sits on a PDF's first page, in points from the page's top left corner.
private func wordFrame(_ word: String, in document: PDFDocument) -> CGRect? {
    guard let page = document.page(at: 0),
          let found = document.findString(word, withOptions: [.literal]).first
    else { return nil }
    let bounds = found.bounds(for: page)
    let box = page.bounds(for: .mediaBox)
    return CGRect(x: bounds.minX, y: box.height - bounds.maxY, width: bounds.width, height: bounds.height)
}

/// The app's sticker and the website's are one label (docs/features/pack-check.md, "The
/// website's sticker").
@MainActor
struct WebStickerTests {
    private let statement: LabelStatement

    init() throws {
        statement = try LabelStatement.load()
    }

    @Test func `the app's label sizes are the statement's, and the same first choice`() throws {
        #expect(StickerFormat.allCases.map(\.rawValue) == statement.formats.map(\.id))
        #expect(try StickerFormat.chosen(in: #require(UserDefaults(suiteName: "WebStickerTests-empty")))
            .rawValue == statement.defaultFormat)
        for stated in statement.formats {
            let format = try #require(StickerFormat(rawValue: stated.id))
            #expect(format.name == stated.name)
            #expect(format.stickerSize == CGSize(width: stated.sticker.width, height: stated.sticker.height))
            #expect(format.pageSize == CGSize(width: stated.page.width, height: stated.page.height))
            if let origin = stated.origin, let pitch = stated.pitch {
                #expect(StickerSheet.sheetOrigin == CGPoint(x: origin.x, y: origin.y))
                #expect(StickerSheet.sheetPitch == CGSize(width: pitch.width, height: pitch.height))
            }
        }
    }

    @Test(arguments: StickerFormat.allCases)
    func `the app's sticker prints the statement's words and its QR code holds the statement's text`(
        format: StickerFormat,
    ) throws {
        for sticker in statement.stickers {
            let file = URL.temporaryDirectory.appending(path: "app-\(UUID().uuidString).pdf")
            try StickerSheet.pdf([sticker.request], format: format).write(to: file)
            let printed = try #require(PDFDocument(url: file)?.string)
            for word in sticker.words {
                #expect(printed.contains(word), "\(sticker.note): \(word)")
            }
            for word in sticker.never {
                #expect(!printed.contains(word), "\(sticker.note): \(word)")
            }
            #expect(sticker.request.code == sticker.qr)
            #expect(StickerFiles.itemCode(in: file) == sticker.sku)
        }
    }

    @Test(arguments: StickerFormat.allCases)
    func `the app's reader scans a sticker the website made, and finds the item`(format: StickerFormat) throws {
        for sticker in statement.stickers {
            let file = LabelStatement.webFile(of: sticker, in: format)
            #expect(FileManager.default.fileExists(atPath: file.path), "no website sticker at \(file.path)")
            // The reader the app trusts to say whose a saved file is.
            #expect(StickerFiles.itemCode(in: file) == sticker.sku, "\(sticker.note)")
            let document = try #require(PDFDocument(url: file))
            #expect(document.pageCount == 1)
            #expect(document.page(at: 0)?.bounds(for: .mediaBox).size == format.pageSize)
            let printed = try #require(document.string)
            for word in sticker.words {
                #expect(printed.contains(word), "\(sticker.note): \(word)")
            }
            for word in sticker.never {
                #expect(!printed.contains(word), "\(sticker.note): \(word)")
            }
        }
    }

    @Test(arguments: StickerFormat.allCases)
    func `the website's sticker has its QR code and each word where the app's has them`(format: StickerFormat) throws {
        for sticker in statement.stickers {
            let appFile = URL.temporaryDirectory.appending(path: "app-\(UUID().uuidString).pdf")
            try StickerSheet.pdf([sticker.request], format: format).write(to: appFile)
            let webFile = LabelStatement.webFile(of: sticker, in: format)

            // The QR code: the same square, to within a module or so.
            let appCode = try #require(qrFrame(in: appFile), "\(sticker.note): the app's QR code was not found")
            let webCode = try #require(qrFrame(in: webFile), "\(sticker.note): the website's QR code was not found")
            #expect(abs(appCode.midX - webCode.midX) < 3, "\(sticker.note): \(appCode) and \(webCode)")
            #expect(abs(appCode.midY - webCode.midY) < 3, "\(sticker.note): \(appCode) and \(webCode)")
            #expect(abs(appCode.width - webCode.width) < 6, "\(sticker.note): \(appCode) and \(webCode)")

            // The words: each starts at the same left edge and sits on the same line. The
            // typefaces differ (the iPad's system font cannot ship on the web), so a line's own
            // height does, a little.
            let app = try #require(PDFDocument(url: appFile))
            let web = try #require(PDFDocument(url: webFile))
            for word in sticker.words {
                let appWord = try #require(wordFrame(word, in: app), "\(sticker.note): the app's \(word)")
                let webWord = try #require(wordFrame(word, in: web), "\(sticker.note): the website's \(word)")
                #expect(abs(appWord.minX - webWord.minX) < 2.5, "\(word): \(appWord) and \(webWord)")
                #expect(abs(appWord.midY - webWord.midY) < 4, "\(word): \(appWord) and \(webWord)")
            }
        }
    }
}

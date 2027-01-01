import APIClient
import CoreGraphics
import Foundation
import ListoraAPI
import Testing
@testable import ClientsFeature

/// Looking at a kept agreement: every page's file read in order and laid out as sheets, a PDF
/// file as one sheet per page of its own, each drawn as a picture.
@MainActor
struct AgreementViewerModelTests {
    private let service = FakeAgreementService()

    private func viewer(_ files: [Data]) -> AgreementViewerModel {
        let pages = service.seed(clientID: "client-1", files: files)
        return AgreementViewerModel(clientID: "client-1", pages: pages, service: service)
    }

    @Test
    func `reads every page in order: a photo is one sheet, a PDF file one sheet per page`() async {
        let photo = AgreementSample.photo()
        let pdf = AgreementSample.pdf(pages: 3)
        let viewer = viewer([photo, pdf])
        #expect(viewer.phase == .loading)
        await viewer.load()
        #expect(viewer.phase == .loaded)
        #expect(viewer.sheets.map(\.source) == [
            .photo(photo),
            .pdf(pdf, index: 0),
            .pdf(pdf, index: 1),
            .pdf(pdf, index: 2),
        ])
        #expect(Set(viewer.sheets.map(\.id)).count == 4)
        #expect(service.fileReads == ["page-1", "page-2"])
    }

    @Test
    func `shows nothing of an agreement with a page that cannot be read, and trying again reads it`() async {
        let viewer = viewer([AgreementSample.photo(), AgreementSample.photo()])
        service.fileFailure = FakeClientsService.offline
        await viewer.load()
        #expect(viewer.phase == .failed(message: "Can't reach Listora. Check that you are online."))
        #expect(viewer.sheets.isEmpty)
        service.fileFailure = nil
        await viewer.load()
        #expect(viewer.phase == .loaded)
        #expect(viewer.sheets.count == 2)
    }

    @Test
    func `a file that is not a PDF after all, or a kind this build does not know, is one sheet that says so`() {
        let broken = AgreementPage(id: "p", kind: .pdf, byteSize: 4, sha256: "")
        #expect(AgreementViewerModel.sheets(of: broken, file: Data("%PDF".utf8)).map(\.source) == [.unreadable])
        let unknown = AgreementPage(id: "q", kind: .other("image/webp"), byteSize: 4, sha256: "")
        #expect(AgreementViewerModel.sheets(of: unknown, file: Data([1, 2, 3, 4])).map(\.source) == [.unreadable])
    }

    // MARK: Drawing a sheet

    @Test
    func `a photo sheet is drawn no larger than asked, in its own shape`() throws {
        let photo = AgreementSample.photo(width: 800, height: 600)
        let image = try #require(AgreementRendering.image(of: .photo(photo), maxPixels: 400))
        #expect(image.width == 400)
        #expect(image.height == 300)
    }

    @Test
    func `a PDF page is drawn on white at the size asked, in the page's shape`() throws {
        let pdf = AgreementSample.pdf(pages: 2, size: CGSize(width: 612, height: 792))
        let image = try #require(AgreementRendering.image(of: .pdf(pdf, index: 1), maxPixels: 792))
        #expect(image.width == 612)
        #expect(image.height == 792)
        // The corner is paper, and the sample's dark bar is where the page drew it: near the top.
        #expect(Pixel(of: image, x: 5, y: 5).isWhite)
        #expect(Pixel(of: image, x: 150, y: 125).isDark)
        #expect(Pixel(of: image, x: 150, y: 700).isWhite)
    }

    @Test
    func `a PDF page shown turned is drawn the way it is shown`() throws {
        let pdf = AgreementSample.pdf(size: CGSize(width: 612, height: 792), rotation: 90)
        let image = try #require(AgreementRendering.image(of: .pdf(pdf, index: 0), maxPixels: 792))
        #expect(image.width == 792)
        #expect(image.height == 612)
    }

    @Test
    func `a page the file does not have, a broken file, and an unreadable sheet draw nothing`() {
        let pdf = AgreementSample.pdf(pages: 1)
        #expect(AgreementRendering.image(of: .pdf(pdf, index: 1), maxPixels: 100) == nil)
        #expect(AgreementRendering.image(of: .pdf(Data("%PDF-nothing".utf8), index: 0), maxPixels: 100) == nil)
        #expect(AgreementRendering.image(of: .photo(Data("not a photo".utf8)), maxPixels: 100) == nil)
        #expect(AgreementRendering.image(of: .unreadable, maxPixels: 100) == nil)
    }

    @Test
    func `a draft's page has a small picture: the photo, or a PDF file's first page`() throws {
        let photo = try AgreementPagePreparation.prepare(AgreementSample.photo(width: 800, height: 600))
        #expect(AgreementRendering.image(of: photo, maxPixels: 200)?.width == 200)
        let pdf = try AgreementPagePreparation.prepare(AgreementSample.pdf(pages: 2))
        #expect(AgreementRendering.image(of: pdf, maxPixels: 396)?.height == 396)
    }

    // MARK: The file and the contract

    @Test
    func `a page's file is used only when it is the file the server named`() {
        let file = Data("an invented page".utf8)
        let base64 = file.base64EncodedString()
        let other = "1ff8a9c3a4a2d3a2f0a0c9ad3e5d5e7a3f5b5e0b0f4d2a3d0b9d1c0a2e4f6a8b"
        let real = AgreementFileCheck.sha256(of: file)
        #expect(AgreementFileCheck.file(base64: base64, byteSize: file.count, sha256: real) == file)
        #expect(AgreementFileCheck.file(base64: base64, byteSize: file.count, sha256: other) == nil)
        #expect(AgreementFileCheck.file(base64: base64, byteSize: file.count + 1, sha256: real) == nil)
        #expect(AgreementFileCheck.file(base64: "not base64 !", byteSize: file.count, sha256: real) == nil)
    }

    @Test
    func `the contract's page is read with its kind: a photo, a PDF, or one added later`() throws {
        func page(_ contentType: String) throws -> AgreementPage {
            let json = """
            { "id": "p1", "contentType": "\(contentType)", "byteSize": 2048,
              "sha256": "\(String(repeating: "ab", count: 32))", "createdAt": "2026-12-01T10:00:00Z" }
            """
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            return try AgreementPage(decoder.decode(Components.Schemas.ClientAgreementPage.self, from: Data(json.utf8)))
        }
        #expect(try page("image/jpeg") == AgreementPage(
            id: "p1", kind: .photo, byteSize: 2048, sha256: String(repeating: "ab", count: 32),
        ))
        #expect(try page("application/pdf").kind == .pdf)
        #expect(try page("image/webp").kind == .other("image/webp"))
    }
}

/// One pixel of a drawn page.
private struct Pixel {
    let red: UInt8
    let green: UInt8
    let blue: UInt8

    /// The pixel `x` from the left and `y` from the top.
    init(of image: CGImage, x: Int, y: Int) {
        var bytes = [UInt8](repeating: 0, count: 4)
        let context = CGContext(
            data: &bytes,
            width: 1,
            height: 1,
            bitsPerComponent: 8,
            bytesPerRow: 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        )
        // The context's origin is its bottom left corner.
        context?.draw(
            image,
            in: CGRect(x: -x, y: -(image.height - 1 - y), width: image.width, height: image.height),
        )
        red = bytes[0]
        green = bytes[1]
        blue = bytes[2]
    }

    var isWhite: Bool {
        red > 240 && green > 240 && blue > 240
    }

    var isDark: Bool {
        red < 80 && green < 80 && blue < 110
    }
}

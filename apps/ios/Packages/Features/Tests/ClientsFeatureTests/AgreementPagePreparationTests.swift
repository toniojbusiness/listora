import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import ClientsFeature

/// A picked photo or file made into a page: a photo drawn anew upright with none of its
/// metadata, a PDF kept as it is, and anything else refused.
struct AgreementPagePreparationTests {
    @Test
    func `a photo leaves as a JPEG with no location, capture time, or camera in it`() throws {
        let picked = AgreementSample.photo(properties: [
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 40.7128,
                kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 74.006,
                kCGImagePropertyGPSLongitudeRef: "W",
            ],
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:12:01 10:00:00"],
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFModel: "Invented Phone 9"],
        ])
        // The sample really carries what a camera writes.
        #expect(AgreementSample.properties(of: picked)[kCGImagePropertyGPSDictionary] != nil)

        let page = try AgreementPagePreparation.prepare(picked)
        #expect(page.kind == .photo)
        #expect(page.data.starts(with: [0xFF, 0xD8, 0xFF]))
        let properties = AgreementSample.properties(of: page.data)
        #expect(properties[kCGImagePropertyGPSDictionary] == nil)
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        #expect(exif?[kCGImagePropertyExifDateTimeOriginal] == nil)
        let tiff = properties[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
        #expect(tiff?[kCGImagePropertyTIFFModel] == nil)
        for word in ["Invented Phone 9", "2026:12:01"] {
            #expect(page.data.range(of: Data(word.utf8)) == nil)
        }
    }

    @Test
    func `a large photo is made smaller, its long side at most 2048 pixels`() throws {
        let page = try AgreementPagePreparation.prepare(AgreementSample.photo(width: 4000, height: 3000))
        let properties = AgreementSample.properties(of: page.data)
        #expect(properties[kCGImagePropertyPixelWidth] as? Int == 2048)
        #expect(properties[kCGImagePropertyPixelHeight] as? Int == 1536)
        #expect(page.data.count <= AgreementRules.maxPageBytes)
    }

    @Test
    func `a photo taken sideways is turned upright, and says nothing more about which way is up`() throws {
        // Orientation 6: the camera was held upright, and the pixels lie on their side.
        let picked = AgreementSample.photo(width: 400, height: 300, properties: [kCGImagePropertyOrientation: 6])
        let page = try AgreementPagePreparation.prepare(picked)
        let properties = AgreementSample.properties(of: page.data)
        #expect(properties[kCGImagePropertyPixelWidth] as? Int == 300)
        #expect(properties[kCGImagePropertyPixelHeight] as? Int == 400)
        #expect((properties[kCGImagePropertyOrientation] as? Int ?? 1) == 1)
    }

    @Test
    func `a PNG or a HEIC photo becomes a JPEG too`() throws {
        for type in [UTType.png, .heic] {
            let page = try AgreementPagePreparation.prepare(AgreementSample.photo(type: type))
            #expect(page.kind == .photo)
            #expect(page.data.starts(with: [0xFF, 0xD8, 0xFF]))
        }
    }

    @Test
    func `a PDF file is kept byte for byte`() throws {
        let pdf = AgreementSample.pdf(pages: 2)
        let page = try AgreementPagePreparation.prepare(pdf)
        #expect(page.kind == .pdf)
        #expect(page.data == pdf)
    }

    @Test
    func `a PDF file larger than 5 MB is refused, with what to do instead`() {
        let large = Data("%PDF-1.7\n".utf8) + Data(count: AgreementRules.maxPageBytes)
        #expect(throws: AgreementPageProblem.tooLarge) {
            try AgreementPagePreparation.prepare(large)
        }
        #expect(
            AgreementPageProblem.tooLarge.message
                == "That file is larger than 5 MB. Take photos of its pages instead.",
        )
    }

    @Test(arguments: [Data(), Data("words, not a picture".utf8), Data([0x50, 0x4B, 0x03, 0x04, 0, 0, 0, 0])])
    func `anything that is not a photo or a PDF file is refused`(picked: Data) {
        #expect(throws: AgreementPageProblem.wrongKind) {
            try AgreementPagePreparation.prepare(picked)
        }
    }
}

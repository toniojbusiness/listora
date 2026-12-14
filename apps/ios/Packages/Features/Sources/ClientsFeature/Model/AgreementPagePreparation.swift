import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A page as it leaves the device: a JPEG photo or a PDF file, never larger than the server takes.
public struct PreparedAgreementPage: Equatable, Sendable {
    public let kind: AgreementPageKind
    public let data: Data
}

/// Why a picked photo or file cannot be a page; `message` is for the seller.
public enum AgreementPageProblem: Error, Equatable, Sendable {
    /// Neither a photo nor a PDF file.
    case wrongKind
    /// A photo that cannot be read.
    case unreadablePhoto
    /// A PDF file larger than a page may be.
    case tooLarge

    public var message: String {
        switch self {
        case .wrongKind:
            "A page must be a photo or a PDF file."
        case .unreadablePhoto:
            "That photo couldn't be read. Choose another, or take the picture again."
        case .tooLarge:
            "That file is larger than 5 MB. Take photos of its pages instead."
        }
    }
}

/// Makes a picked photo or file into a page (docs/features/clients.md, "The signed agreement").
///
/// A photo of any kind (JPEG, HEIC, PNG) is drawn anew upright, at most
/// ``AgreementRules/maxPhotoPixels`` on its long side, and written as a JPEG with none of the
/// source's metadata: no location, no capture time. A PDF file is kept as it is. Neither is read
/// for what it says: nothing here, and nothing in this feature, runs text recognition on a page.
public enum AgreementPagePreparation {
    /// JPEG quality of a photo page: text on paper stays sharp, and a page stays well under 5 MiB.
    static let jpegQuality = 0.8
    /// `%PDF-`, the first bytes of every PDF file.
    private static let pdfMagic: [UInt8] = [0x25, 0x50, 0x44, 0x46, 0x2D]

    public static func prepare(_ picked: Data) throws(AgreementPageProblem) -> PreparedAgreementPage {
        if picked.starts(with: pdfMagic) {
            guard picked.count <= AgreementRules.maxPageBytes else { throw .tooLarge }
            return PreparedAgreementPage(kind: .pdf, data: picked)
        }
        guard let source = CGImageSourceCreateWithData(picked as CFData, nil),
              CGImageSourceGetCount(source) > 0,
              CGImageSourceGetType(source) != nil
        else { throw .wrongKind }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            // Turns the pixels upright, so the orientation tag is not needed.
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: AgreementRules.maxPhotoPixels,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw .unreadablePhoto
        }
        return try prepare(image)
    }

    /// A page from pixels already upright.
    static func prepare(_ image: CGImage) throws(AgreementPageProblem) -> PreparedAgreementPage {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output, UTType.jpeg.identifier as CFString, 1, nil,
        ) else { throw .unreadablePhoto }
        // Only the compression quality: no source properties are passed, so no metadata is written.
        CGImageDestinationAddImage(
            destination,
            image,
            [kCGImageDestinationLossyCompressionQuality: jpegQuality] as CFDictionary,
        )
        guard CGImageDestinationFinalize(destination) else { throw .unreadablePhoto }
        let data = output as Data
        guard data.count <= AgreementRules.maxPageBytes else { throw .tooLarge }
        return PreparedAgreementPage(kind: .photo, data: data)
    }
}

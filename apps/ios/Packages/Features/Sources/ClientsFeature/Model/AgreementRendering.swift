import CoreGraphics
import Foundation
import ImageIO

/// Draws a page of a signed agreement as pixels, to show it: a photo decoded, or one page of a
/// PDF file drawn on white. Nothing here reads a page for what it says: the photo is shown as an
/// image and a PDF page is drawn to a bitmap, so no text of it is ever selectable or recognized.
public enum AgreementRendering {
    /// The long side of a page as the viewer draws it, in pixels.
    public static let viewerPixels = 2400
    /// The long side of a page's small picture in a draft, in pixels.
    public static let thumbnailPixels = 360

    /// The page's picture, at most `maxPixels` on its long side; nil when it cannot be drawn.
    public static func image(of source: AgreementSheet.Source, maxPixels: Int) -> CGImage? {
        switch source {
        case let .photo(data):
            photo(data, maxPixels: maxPixels)
        case let .pdf(data, index):
            pdfPage(data, index: index, maxPixels: maxPixels)
        case .unreadable:
            nil
        }
    }

    /// The first screenful of a file: the photo, or a PDF file's first page.
    public static func image(of page: PreparedAgreementPage, maxPixels: Int) -> CGImage? {
        switch page.kind {
        case .photo: photo(page.data, maxPixels: maxPixels)
        case .pdf: pdfPage(page.data, index: 0, maxPixels: maxPixels)
        case .other: nil
        }
    }

    private static func photo(_ data: Data, maxPixels: Int) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    private static func pdfPage(_ data: Data, index: Int, maxPixels: Int) -> CGImage? {
        guard let provider = CGDataProvider(data: data as CFData),
              let document = CGPDFDocument(provider),
              document.isUnlocked,
              // CGPDFDocument counts its pages from 1.
              let page = document.page(at: index + 1)
        else { return nil }
        let box = page.getBoxRect(.cropBox)
        let turned = !page.rotationAngle.isMultiple(of: 180)
        let pageSize = turned ? CGSize(width: box.height, height: box.width) : box.size
        guard pageSize.width > 0, pageSize.height > 0 else { return nil }
        let scale = CGFloat(maxPixels) / max(pageSize.width, pageSize.height)
        let width = max(1, Int((pageSize.width * scale).rounded()))
        let height = max(1, Int((pageSize.height * scale).rounded()))
        guard let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ) else { return nil }
        let bounds = CGRect(x: 0, y: 0, width: width, height: height)
        // Paper is white, whatever the app's appearance.
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(bounds)
        context.interpolationQuality = .high
        // Fits the page's box into the bitmap, upright; scales it up too, which
        // `getDrawingTransform` alone never does.
        let fitted = CGRect(origin: .zero, size: pageSize)
        context.scaleBy(x: scale, y: scale)
        context.concatenate(page.getDrawingTransform(.cropBox, rect: fitted, rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(page)
        return context.makeImage()
    }
}

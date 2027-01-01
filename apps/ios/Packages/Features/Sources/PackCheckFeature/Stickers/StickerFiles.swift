import Core
import CoreGraphics
import CoreImage
import Foundation

/// Sticker files inside the folder the seller chose (docs/features/pack-check.md, "Saving a
/// sticker as a file"): `Listora Stickers/<client's letters>/<number>.pdf`. All of it is plain
/// file work, safe off the main thread.
enum StickerFiles {
    /// A sticker's file, once written.
    struct Saved: Equatable, Sendable {
        let place: StickerFilePlace
        /// 1 for the item's own name; 2 and up when that name holds another item's sticker.
        let copy: Int
        let url: URL

        /// `Listora Stickers/JR/8.pdf`.
        var path: String {
            place.path(copy: copy)
        }

        /// The file's name alone: `8.pdf`.
        var fileName: String {
            place.fileName(copy: copy)
        }

        /// Whether the item's own name was taken by another item's sticker.
        var isBesideAnother: Bool {
            copy > 1
        }
    }

    /// More files of one name than this is not a real folder; the save stops instead of looping.
    private static let mostCopies = 500

    /// The "Listora Stickers" folder: inside the chosen folder, or the chosen folder itself when
    /// she picked one of that name (picking the folder again after it moved).
    static func root(in chosen: URL) -> URL {
        chosen.lastPathComponent == StickerFilePlace.rootFolder
            ? chosen
            : chosen.appending(path: StickerFilePlace.rootFolder, directoryHint: .isDirectory)
    }

    /// Writes one item's sticker to its place under the chosen folder. Saving an item again
    /// replaces that item's own file. A file of the same name that is not this item's sticker
    /// (another item's, or anything else) is never touched: this one is saved beside it as
    /// `8 (2).pdf`, and ``Saved/isBesideAnother`` says so.
    static func save(_ pdf: Data, of sticker: StickerRequest, in chosen: URL) throws -> Saved {
        let place = StickerFilePlace(sticker)
        let folder = root(in: chosen).appending(path: place.folder, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for copy in 1 ... mostCopies {
            let url = folder.appending(path: place.fileName(copy: copy), directoryHint: .notDirectory)
            if !FileManager.default.fileExists(atPath: url.path) || itemCode(in: url) == sticker.sku {
                try write(pdf, to: url)
                return Saved(place: place, copy: copy, url: url)
            }
        }
        throw CocoaError(.fileWriteFileExists)
    }

    /// Writes a file that is not one item's (many stickers in one PDF) into "Listora Stickers"
    /// itself, never over a file already there: a second one of the same name is `name (2).pdf`.
    static func save(_ pdf: Data, named name: String, in chosen: URL) throws -> URL {
        let folder = root(in: chosen)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for copy in 1 ... mostCopies {
            let fileName = copy > 1 ? "\(name) (\(copy)).pdf" : "\(name).pdf"
            let url = folder.appending(path: fileName, directoryHint: .notDirectory)
            if !FileManager.default.fileExists(atPath: url.path) {
                try write(pdf, to: url)
                return url
            }
        }
        throw CocoaError(.fileWriteFileExists)
    }

    /// The item whose sticker a PDF holds: the system code in the QR code on its first page, which
    /// is what makes a file one item's whatever it is called. Nil for a file that is not a
    /// Listora item sticker.
    static func itemCode(in file: URL) -> String? {
        guard let document = CGPDFDocument(file as CFURL), let page = document.page(at: 1) else { return nil }
        let box = page.getBoxRect(.mediaBox)
        guard box.width > 0, box.height > 0 else { return nil }
        // A sticker's QR code is about an inch across: 4 pixels a point reads it surely, and a
        // letter sheet stays a few megabytes of gray.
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
        context.translateBy(x: -box.minX, y: -box.minY)
        context.drawPDFPage(page)
        guard let image = context.makeImage(),
              let detector = CIDetector(
                  ofType: CIDetectorTypeQRCode,
                  context: nil,
                  options: [CIDetectorAccuracy: CIDetectorAccuracyHigh],
              )
        else { return nil }
        for feature in detector.features(in: CIImage(cgImage: image)) {
            if let text = (feature as? CIQRCodeFeature)?.messageString, case let .item(sku) = StickerScan(text) {
                return sku
            }
        }
        return nil
    }

    /// One whole file or none: written beside its place and moved in, under the file coordinator,
    /// which a folder in iCloud Drive or another app's storage needs to see the change.
    private static func write(_ data: Data, to url: URL) throws {
        var coordinationError: NSError?
        var writeError: (any Error)?
        NSFileCoordinator()
            .coordinate(writingItemAt: url, options: .forReplacing, error: &coordinationError) { target in
                do {
                    try data.write(to: target, options: .atomic)
                } catch {
                    writeError = error
                }
            }
        if let error = coordinationError ?? writeError {
            throw error
        }
    }
}

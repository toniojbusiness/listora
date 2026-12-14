import APIClient
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers
@testable import ClientsFeature

/// The signed agreement calls as the models see them, kept in memory and behaving as the server
/// does (docs/features/clients.md): an uploaded page is part of the agreement only once a save
/// names it, a save deletes every other page of the client, and a repeated upload answers the
/// same page. Every file here is invented.
final class FakeAgreementService: ClientAgreementService, @unchecked Sendable {
    private struct Stored {
        let page: AgreementPage
        let file: Data
    }

    /// Every page of a client, saved or not, by id.
    private var stored: [String: [String: Stored]] = [:]
    /// The ids of a client's agreement, in order.
    private var saved: [String: [String]] = [:]
    private var uploadedByKey: [String: AgreementPage] = [:]
    private var nextPage = 1

    var readFailure: APIFailure?
    /// The upload call (1 for the first) that fails, with what it fails with.
    var uploadFailure: (call: Int, failure: APIFailure)?
    var saveFailure: APIFailure?
    var removeFailure: APIFailure?
    var fileFailure: APIFailure?
    /// Runs inside `agreement`, before it answers.
    var duringRead: (@Sendable () async -> Void)?
    /// Runs inside each upload, before it answers.
    var duringUpload: (@Sendable () async -> Void)?
    /// Runs inside `saveAgreement`, before it answers.
    var duringSave: (@Sendable () async -> Void)?

    private(set) var readCalls = 0
    /// The idempotency key of each upload call, in order.
    private(set) var uploadKeys: [String] = []
    /// The page ids of each save call.
    private(set) var saves: [[String]] = []
    private(set) var removeCalls = 0
    /// The id of each page whose file was read, in order.
    private(set) var fileReads: [String] = []

    /// Keeps an agreement of these files for a client, as if saved earlier.
    @discardableResult
    func seed(clientID: String, files: [Data]) -> [AgreementPage] {
        let pages = files.map { store($0, clientID: clientID) }
        saved[clientID] = pages.map(\.id)
        return pages
    }

    /// The agreement's pages as the server holds them.
    func pages(of clientID: String) -> [AgreementPage] {
        (saved[clientID] ?? []).compactMap { stored[clientID]?[$0]?.page }
    }

    /// Every page of a client the server holds, saved or not.
    func storedCount(of clientID: String) -> Int {
        stored[clientID]?.count ?? 0
    }

    /// Takes a page's file off the server behind the app's back.
    func lose(pageID: String, clientID: String) {
        stored[clientID]?[pageID] = nil
    }

    private func store(_ file: Data, clientID: String) -> AgreementPage {
        let page = AgreementPage(
            id: "page-\(nextPage)",
            kind: file.starts(with: Array("%PDF-".utf8)) ? .pdf : .photo,
            byteSize: file.count,
            sha256: String(repeating: "0", count: 64),
        )
        nextPage += 1
        stored[clientID, default: [:]][page.id] = Stored(page: page, file: file)
        return page
    }

    // MARK: ClientAgreementService

    func agreement(clientID: String) async throws(APIFailure) -> [AgreementPage] {
        readCalls += 1
        await duringRead?()
        if let readFailure {
            throw readFailure
        }
        return pages(of: clientID)
    }

    func uploadAgreementPage(
        clientID: String,
        file: Data,
        idempotencyKey: String,
    ) async throws(APIFailure) -> AgreementPage {
        uploadKeys.append(idempotencyKey)
        await duringUpload?()
        if let uploadFailure, uploadFailure.call == uploadKeys.count {
            throw uploadFailure.failure
        }
        if let again = uploadedByKey[idempotencyKey] {
            return again
        }
        let page = store(file, clientID: clientID)
        uploadedByKey[idempotencyKey] = page
        return page
    }

    func saveAgreement(clientID: String, pageIDs: [String]) async throws(APIFailure) -> [AgreementPage] {
        saves.append(pageIDs)
        await duringSave?()
        if let saveFailure {
            throw saveFailure
        }
        let held = stored[clientID] ?? [:]
        guard pageIDs.allSatisfy({ held[$0] != nil }) else {
            throw FakeClientsService.failure(
                422, "validation_failed", "A page of this agreement is no longer there. Add it again.",
            )
        }
        stored[clientID] = held.filter { pageIDs.contains($0.key) }
        saved[clientID] = pageIDs
        return pages(of: clientID)
    }

    func removeAgreement(clientID: String) async throws(APIFailure) {
        removeCalls += 1
        if let removeFailure {
            throw removeFailure
        }
        stored[clientID] = nil
        saved[clientID] = nil
    }

    func agreementFile(clientID: String, pageID: String) async throws(APIFailure) -> Data {
        fileReads.append(pageID)
        if let fileFailure {
            throw fileFailure
        }
        guard let file = stored[clientID]?[pageID]?.file else {
            throw FakeClientsService.failure(404, "not_found", "Agreement page was not found.")
        }
        return file
    }
}

/// Invented files for the agreement tests: photos drawn here and PDF files written here.
enum AgreementSample {
    /// A plain picture, `width` by `height` pixels.
    static func image(width: Int, height: Int) -> CGImage {
        let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        )
        context?.setFillColor(CGColor(red: 0.96, green: 0.94, blue: 0.9, alpha: 1))
        context?.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context?.setFillColor(CGColor(red: 0.1, green: 0.1, blue: 0.2, alpha: 1))
        context?.fill(CGRect(x: width / 8, y: height / 8, width: width / 2, height: height / 16))
        guard let image = context?.makeImage() else { fatalError("could not draw a sample picture") }
        return image
    }

    /// A photo file of `type`, with whatever `properties` its camera would have written.
    static func photo(
        width: Int = 400,
        height: Int = 300,
        type: UTType = .jpeg,
        properties: [CFString: Any] = [:],
    ) -> Data {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, type.identifier as CFString, 1, nil) else {
            fatalError("could not write a sample photo")
        }
        CGImageDestinationAddImage(destination, image(width: width, height: height), properties as CFDictionary)
        CGImageDestinationFinalize(destination)
        return output as Data
    }

    /// A PDF file of `pages` pages, each `size` points, shown turned by `rotation` degrees.
    static func pdf(pages: Int = 1, size: CGSize = CGSize(width: 612, height: 792), rotation: Int = 0) -> Data {
        let output = NSMutableData()
        var box = CGRect(origin: .zero, size: size)
        guard let consumer = CGDataConsumer(data: output),
              let context = CGContext(consumer: consumer, mediaBox: &box, nil)
        else { fatalError("could not write a sample PDF") }
        for _ in 0 ..< pages {
            context.beginPDFPage(nil)
            context.setFillColor(CGColor(red: 0.1, green: 0.1, blue: 0.2, alpha: 1))
            context.fill(CGRect(x: 72, y: size.height - 144, width: size.width / 2, height: 36))
            context.endPDFPage()
        }
        context.closePDF()
        guard rotation != 0, let document = PDFDocument(data: output as Data) else { return output as Data }
        for index in 0 ..< document.pageCount {
            document.page(at: index)?.rotation = rotation
        }
        return document.dataRepresentation() ?? output as Data
    }

    /// What a decoded photo says about itself.
    static func properties(of photo: Data) -> [CFString: Any] {
        guard let source = CGImageSourceCreateWithData(photo as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        else { return [:] }
        return properties
    }
}

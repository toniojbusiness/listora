import APIClient
import CoreGraphics
import Foundation
import Observation

/// One screenful of the agreement as the seller looks at it: a photo page, or one page of a PDF
/// file.
public struct AgreementSheet: Identifiable, Equatable, Sendable {
    public enum Source: Equatable, Sendable {
        case photo(Data)
        /// Page `index` (from 0) of a PDF file.
        case pdf(Data, index: Int)
        /// A file that cannot be drawn here: a locked PDF, or a kind this build does not know.
        case unreadable
    }

    public let id: String
    public let source: Source
}

/// Looking at a kept agreement, full screen: reads each page's file as the signed-in seller and
/// lays them out as sheets, a PDF file as one sheet per page of its own. The files are held in
/// memory while the viewer is open and nowhere else: nothing is written to disk or to a cache,
/// and nothing reads a page for its text.
@MainActor
@Observable
public final class AgreementViewerModel: Identifiable {
    public enum Phase: Equatable {
        case loading
        case loaded
        /// A page could not be read; `message` is safe to show.
        case failed(message: String)
    }

    nonisolated public let id = UUID()
    public private(set) var phase: Phase = .loading
    public private(set) var sheets: [AgreementSheet] = []

    private let clientID: String
    private let pages: [AgreementPage]
    private let service: any ClientAgreementService

    public init(clientID: String, pages: [AgreementPage], service: any ClientAgreementService) {
        self.clientID = clientID
        self.pages = pages
        self.service = service
    }

    /// Reads every page's file, in order. All of them or none: an agreement with a page missing
    /// is not shown as if it were whole.
    public func load() async {
        phase = .loading
        var read: [AgreementSheet] = []
        do {
            for page in pages {
                let file = try await service.agreementFile(clientID: clientID, pageID: page.id)
                read += Self.sheets(of: page, file: file)
            }
        } catch {
            guard !Task.isCancelled else { return }
            phase = .failed(message: error.message)
            return
        }
        guard !Task.isCancelled else { return }
        sheets = read
        phase = .loaded
    }

    /// The sheets of one page's file.
    static func sheets(of page: AgreementPage, file: Data) -> [AgreementSheet] {
        switch page.kind {
        case .photo:
            return [AgreementSheet(id: page.id, source: .photo(file))]
        case .pdf:
            guard let provider = CGDataProvider(data: file as CFData),
                  let document = CGPDFDocument(provider),
                  document.isUnlocked,
                  document.numberOfPages > 0
            else { return [AgreementSheet(id: page.id, source: .unreadable)] }
            return (0 ..< document.numberOfPages).map { index in
                AgreementSheet(id: "\(page.id)#\(index)", source: .pdf(file, index: index))
            }
        case .other:
            return [AgreementSheet(id: page.id, source: .unreadable)]
        }
    }
}

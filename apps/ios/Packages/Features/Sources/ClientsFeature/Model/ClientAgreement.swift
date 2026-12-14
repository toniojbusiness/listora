import Foundation

/// What a page of a signed agreement is.
public enum AgreementPageKind: Hashable, Sendable {
    /// A photo of the paper.
    case photo
    /// A PDF file, which may hold several pages of its own.
    case pdf
    /// A kind of file added after this build; it is kept and counted, and cannot be shown here.
    case other(String)
}

/// One page of the signed agreement kept with a client (docs/features/clients.md): a photo or a
/// PDF file. It names the file; the file itself is read only when the seller opens it.
public struct AgreementPage: Identifiable, Equatable, Sendable {
    public let id: String
    public let kind: AgreementPageKind
    public let byteSize: Int
    /// Lowercase hex SHA-256 of the file, which a read is checked against.
    public let sha256: String

    public init(id: String, kind: AgreementPageKind, byteSize: Int, sha256: String) {
        self.id = id
        self.kind = kind
        self.byteSize = byteSize
        self.sha256 = sha256
    }
}

/// The limits and words of a signed agreement, the same as the server's.
public enum AgreementRules {
    /// An agreement holds up to this many pages; a PDF file counts as one.
    public static let maxPages = 6
    /// The largest file of a page: 5 MiB.
    public static let maxPageBytes = 5 * 1024 * 1024
    /// The long side of a photo as it leaves the device, in pixels.
    public static let maxPhotoPixels = 2048

    /// What the seller is asked once, before adding the paper: Listora keeps no bank, card, tax,
    /// or ID number anywhere, so none should be on the picture either.
    public static let numbersNotice =
        "Before you take the picture, cover or leave out any bank, card, or ID numbers on the paper. "
            + "Listora keeps none of those."

    /// "3 pages", "1 PDF file", or "3 files" when photos and PDF files are mixed.
    public static func summary(of pages: [AgreementPage]) -> String {
        let count = pages.count
        if pages.allSatisfy({ $0.kind == .photo }) {
            return count == 1 ? "1 page" : "\(count) pages"
        }
        if pages.allSatisfy({ $0.kind == .pdf }) {
            return count == 1 ? "1 PDF file" : "\(count) PDF files"
        }
        return count == 1 ? "1 file" : "\(count) files"
    }

    /// `1.2 MB`: a file's size as Files shows it.
    public static func size(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }
}

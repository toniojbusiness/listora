import Foundation

/// The clients' signed agreements in a full backup (docs/features/backups.md, "Signed
/// agreements").
extension BackupBuilder {
    static let agreementsLeftOutFileName = "Agreements left out.txt"

    /// Reads each page of the clients' signed agreements and writes it into the locked zip, one
    /// at a time. A page that is gone, or that is not the file the server named, is left out and
    /// the zip says which; a page out of reach stops the backup.
    func addAgreementPages(
        _ pages: [BackupAgreementPage],
        to writer: ZipArchiveWriter,
        modified: Date,
    ) async throws {
        var leftOut: [BackupAgreementPage] = []
        for page in pages {
            try checkCancelled()
            let data: Data?
            do {
                data = try await service.agreementPage(page)
            } catch {
                throw BackupFailure.agreementsUnreachable
            }
            guard let data, page.matches(data) else {
                leftOut.append(page)
                continue
            }
            try writer.add(path: page.path, data: data, modified: modified)
        }
        if !leftOut.isEmpty {
            let note = Self.agreementsLeftOutNote(leftOut)
            try writer.add(
                path: Self.agreementsLeftOutFileName, data: Data(note.utf8), modified: modified, compresses: true,
            )
        }
    }

    /// The note a zip gets when a signed agreement was removed or replaced while it was being made.
    static func agreementsLeftOutNote(_ pages: [BackupAgreementPage]) -> String {
        let lines = [
            pages.count == 1
                ? "1 page of a signed agreement was removed while this backup was being made, so it is not in it:"
                : "\(pages.count) pages of signed agreements were removed while this backup was being made, "
                + "so they are not in it:",
            "",
        ] + pages.map(\.path)
        return lines.joined(separator: "\r\n") + "\r\n"
    }
}

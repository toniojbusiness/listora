import CryptoKit
import Foundation

/// Why a photo could not be read now. The backup stops and can be made again later: a backup
/// that silently lacked photos would be worse than none.
struct PhotoUnreachable: Error, Equatable {}

/// Where a full backup's photos are read from.
protocol BackupPhotoSource: Sendable {
    /// The photo's bytes; nil when it is no longer there (deleted since the backup was listed).
    /// Throws when it cannot be reached now.
    func photo(at url: URL) async throws(PhotoUnreachable) -> Data?
}

/// ``BackupPhotoSource`` over URLSession: the photos' own unguessable URLs, read without the
/// session's token, which they neither need nor should see.
struct URLSessionPhotoSource: BackupPhotoSource {
    let session: URLSession

    init(session: URLSession = .shared) {
        self.session = session
    }

    func photo(at url: URL) async throws(PhotoUnreachable) -> Data? {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(from: url)
        } catch {
            throw PhotoUnreachable()
        }
        guard let status = (response as? HTTPURLResponse)?.statusCode else { throw PhotoUnreachable() }
        switch status {
        case 200: return data
        case 403, 404, 410: return nil
        default: throw PhotoUnreachable()
        }
    }
}

extension BackupPhoto {
    /// Whether `data` is this photo: the size and the SHA-256 the server named.
    func matches(_ data: Data) -> Bool {
        BackupChecksum.matches(data, byteSize: byteSize, sha256: sha256)
    }
}

extension BackupAgreementPage {
    /// Whether `data` is this page: the size and the SHA-256 the server named.
    func matches(_ data: Data) -> Bool {
        BackupChecksum.matches(data, byteSize: byteSize, sha256: sha256)
    }
}

enum BackupChecksum {
    static func matches(_ data: Data, byteSize: Int, sha256: String) -> Bool {
        guard data.count == byteSize else { return false }
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return digest == sha256
    }
}

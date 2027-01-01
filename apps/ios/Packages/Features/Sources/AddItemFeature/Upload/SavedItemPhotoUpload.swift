import APIClient
import Foundation

/// The two requests that add one photo to an item, each with a key of its own, so sending the
/// same photo again after a lost answer never adds it twice.
struct SavedItemPhotoKeys: Equatable, Sendable {
    let session: String
    let attach: String

    init(session: String = UUID().uuidString, attach: String = UUID().uuidString) {
        self.session = session
        self.attach = attach
    }
}

/// Adds one prepared photo to an item that is already saved: an upload session of the one file,
/// its bytes sent to the session's target, then the file attached to the item after the photos
/// it has. A protocol so the model's tests run against a fake.
protocol SavedItemPhotoAdding: Sendable {
    func add(_ photo: PreparedPhoto, role: PhotoRole, toItem itemID: String, keys: SavedItemPhotoKeys)
        async throws(APIFailure)
}

/// ``SavedItemPhotoAdding`` over the upload API, sending the bytes while the screen is open. The
/// Add screen's queue is for drafts kept on this device, which a saved item is not.
struct SavedItemPhotoUploader: SavedItemPhotoAdding {
    let api: UploadAPI
    var uploads: URLSession = .shared

    func add(_ photo: PreparedPhoto, role: PhotoRole, toItem itemID: String, keys: SavedItemPhotoKeys)
        async throws(APIFailure)
    {
        let (_, file) = try await api.createUploadSession(
            idempotencyKey: keys.session,
            byteSize: photo.data.count,
            sha256: photo.sha256,
        )
        // A file already uploaded (the same photo sent again) is only attached.
        if file.status == .pending, let target = file.target {
            try await send(photo.data, to: target)
        }
        if file.status != .attached {
            _ = try await api.attachPhoto(
                itemID: itemID,
                idempotencyKey: keys.attach,
                request: AttachRequest(
                    uploadFileID: file.id,
                    role: role,
                    width: photo.width,
                    height: photo.height,
                    tagReads: nil,
                ),
            )
        }
    }

    private func send(_ jpeg: Data, to target: UploadTarget) async throws(APIFailure) {
        var request = URLRequest(url: target.url)
        request.httpMethod = "PUT"
        for header in target.headers {
            request.setValue(header.value, forHTTPHeaderField: header.name)
        }
        let status: Int
        do {
            let (_, response) = try await uploads.upload(for: request, from: jpeg)
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
        } catch {
            throw .networkUnavailable
        }
        guard (200 ..< 300).contains(status) else {
            throw APIFailure(
                statusCode: status,
                code: "upload_failed",
                message: "The photo didn't upload. Try again.",
                retryable: true,
            )
        }
    }
}

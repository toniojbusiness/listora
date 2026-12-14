import APIClient
import Foundation
import ListoraAPI

/// The backup calls (docs/features/backups.md), a protocol so the builder's tests run against a
/// fake.
protocol BackupService: Sendable {
    /// The files of a backup, and for the full one its photos. Days are counted in `timeZone`.
    func contents(of kind: BackupKind, timeZone: String) async throws(APIFailure) -> BackupContents
    /// The file of one page of a client's signed agreement, read as the signed-in seller; nil
    /// when the page is no longer there (the agreement was removed or replaced since the backup
    /// was listed). Only the full backup calls it. The answer must never be kept anywhere but in
    /// the locked zip: not in a cache, not on disk.
    func agreementPage(_ page: BackupAgreementPage) async throws(APIFailure) -> Data?
}

/// ``BackupService`` over the generated client.
public struct APIBackupService: BackupService {
    let client: ListoraAPI.Client

    public init(client: ListoraAPI.Client) {
        self.client = client
    }

    func contents(of kind: BackupKind, timeZone: String) async throws(APIFailure) -> BackupContents {
        switch kind {
        case .small: try await small(timeZone: timeZone)
        case .full: try await full(timeZone: timeZone)
        }
    }

    private func small(timeZone: String) async throws(APIFailure) -> BackupContents {
        switch try await call({ try await client.getSmallBackup(query: .init(timeZone: timeZone)) }) {
        case let .ok(response):
            return try BackupContents(decode { try response.body.json })
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func full(timeZone: String) async throws(APIFailure) -> BackupContents {
        switch try await call({ try await client.getFullBackup(query: .init(timeZone: timeZone)) }) {
        case let .ok(response):
            return try BackupContents(decode { try response.body.json })
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func agreementPage(_ page: BackupAgreementPage) async throws(APIFailure) -> Data? {
        let output = try await call {
            try await client.getClientAgreementPage(path: .init(clientId: page.clientID, agreementPageId: page.pageID))
        }
        switch output {
        case let .ok(response):
            return try Data(base64Encoded: decode { try response.body.json }.dataBase64)
        case .notFound:
            return nil
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func call<Output>(_ body: () async throws -> Output) async throws(APIFailure) -> Output {
        do {
            return try await body()
        } catch {
            throw APIFailure(error)
        }
    }

    private func decode<Value>(_ body: () throws -> Value) throws(APIFailure) -> Value {
        do {
            return try body()
        } catch {
            throw APIFailure(error)
        }
    }
}

extension BackupContents {
    /// The contract's `Backup`. A photo whose URL cannot be read as one is an answer the app
    /// cannot use, the same as one it cannot decode.
    init(_ backup: Components.Schemas.Backup) throws(APIFailure) {
        var photos: [BackupPhoto] = []
        photos.reserveCapacity(backup.photos.count)
        for photo in backup.photos {
            guard let url = URL(string: photo.url), url.scheme == "https" || url.scheme == "http" else {
                throw APIFailure(
                    statusCode: nil,
                    code: "invalid_response",
                    message: "Listora sent an answer this version of the app cannot read.",
                    retryable: true,
                )
            }
            photos.append(BackupPhoto(path: photo.path, url: url, byteSize: Int(photo.byteSize), sha256: photo.sha256))
        }
        self.init(
            fileName: backup.fileName,
            files: backup.files.map { BackupTextFile(name: $0.name, content: $0.content) },
            photos: photos,
            agreementPages: backup.agreementPages.map {
                BackupAgreementPage(
                    path: $0.path,
                    clientID: $0.clientId,
                    pageID: $0.pageId,
                    byteSize: Int($0.byteSize),
                    sha256: $0.sha256,
                )
            },
        )
    }
}

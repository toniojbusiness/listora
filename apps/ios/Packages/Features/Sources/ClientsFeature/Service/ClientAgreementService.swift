import APIClient
import CryptoKit
import Foundation
import ListoraAPI

/// The calls of a client's signed agreement (docs/features/clients.md), a protocol so the
/// models' tests run against a fake.
///
/// A page's file is read only through ``agreementFile(clientID:pageID:)``, as the signed-in
/// seller. Its answer is never kept: not in a cache, not on disk. The offline read cache must
/// not take it in.
public protocol ClientAgreementService: Sendable {
    /// The agreement's pages, in order; none when no agreement is kept.
    func agreement(clientID: String) async throws(APIFailure) -> [AgreementPage]
    /// Stores one page's file: a JPEG photo or a PDF. It is part of the agreement only once
    /// ``saveAgreement(clientID:pageIDs:)`` names it.
    func uploadAgreementPage(
        clientID: String,
        file: Data,
        idempotencyKey: String,
    ) async throws(APIFailure) -> AgreementPage
    /// Makes the named pages the agreement, in that order. Every other page of the client is
    /// deleted, so naming only new pages replaces the agreement.
    func saveAgreement(clientID: String, pageIDs: [String]) async throws(APIFailure) -> [AgreementPage]
    /// Deletes the agreement with every page's file.
    func removeAgreement(clientID: String) async throws(APIFailure)
    /// A page's file, checked against the size and SHA-256 the server names.
    func agreementFile(clientID: String, pageID: String) async throws(APIFailure) -> Data
}

extension APIClientsService {
    public func agreement(clientID: String) async throws(APIFailure) -> [AgreementPage] {
        switch try await call({ try await client.getClientAgreement(path: .init(clientId: clientID)) }) {
        case let .ok(response):
            return try decode { try response.body.json }.pages.map(AgreementPage.init)
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func uploadAgreementPage(
        clientID: String,
        file: Data,
        idempotencyKey: String,
    ) async throws(APIFailure) -> AgreementPage {
        let output = try await call {
            try await client.addClientAgreementPage(
                path: .init(clientId: clientID),
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(dataBase64: file.base64EncodedString())),
            )
        }
        switch output {
        case let .created(response):
            return try AgreementPage(decode { try response.body.json })
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .contentTooLarge(response):
            throw APIFailure(statusCode: 413, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func saveAgreement(clientID: String, pageIDs: [String]) async throws(APIFailure) -> [AgreementPage] {
        let output = try await call {
            try await client.replaceClientAgreement(
                path: .init(clientId: clientID),
                body: .json(.init(pageIds: pageIDs)),
            )
        }
        switch output {
        case let .ok(response):
            return try decode { try response.body.json }.pages.map(AgreementPage.init)
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response):
            throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func removeAgreement(clientID: String) async throws(APIFailure) {
        switch try await call({ try await client.deleteClientAgreement(path: .init(clientId: clientID)) }) {
        case .noContent:
            return
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    public func agreementFile(clientID: String, pageID: String) async throws(APIFailure) -> Data {
        let output = try await call {
            try await client.getClientAgreementPage(path: .init(clientId: clientID, agreementPageId: pageID))
        }
        switch output {
        case let .ok(response):
            let content = try decode { try response.body.json }
            guard let file = AgreementFileCheck.file(
                base64: content.dataBase64,
                byteSize: Int(content.byteSize),
                sha256: content.sha256,
            ) else {
                throw APIFailure(
                    statusCode: nil,
                    code: "invalid_response",
                    message: "Listora sent an answer this version of the app cannot read.",
                    retryable: true,
                )
            }
            return file
        case let .notFound(response):
            throw APIFailure(statusCode: 404, response: response)
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }
}

/// A page's file as the server sent it, or nil when it is not the file the server named.
enum AgreementFileCheck {
    static func file(base64: String, byteSize: Int, sha256: String) -> Data? {
        guard let file = Data(base64Encoded: base64), file.count == byteSize else { return nil }
        return self.sha256(of: file) == sha256 ? file : nil
    }

    /// Lowercase hex SHA-256 of a file.
    static func sha256(of file: Data) -> String {
        SHA256.hash(data: file).map { String(format: "%02x", $0) }.joined()
    }
}

extension AgreementPage {
    init(_ page: Components.Schemas.ClientAgreementPage) {
        self.init(
            id: page.id,
            kind: AgreementPageKind(page.contentType),
            byteSize: Int(page.byteSize),
            sha256: page.sha256,
        )
    }
}

extension AgreementPageKind {
    init(_ contentType: Components.Schemas.ClientAgreementContentType) {
        switch contentType.value1 {
        case .imageJpeg: self = .photo
        case .applicationPdf: self = .pdf
        case nil: self = .other(contentType.value2 ?? "")
        }
    }
}

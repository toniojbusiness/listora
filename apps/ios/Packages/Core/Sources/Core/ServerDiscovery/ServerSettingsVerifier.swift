import CryptoKit
import Foundation

/// Checks a signed settings file (docs/features/server-discovery.md). The file is JSON with the
/// layout's name, the settings as base64 (the payload), and an Ed25519 signature over the name, a
/// line break, and the payload's bytes. A file is accepted only when a public key built into the
/// app made its signature and every value in it is in form; the tool that signs files checks them
/// the same way (scripts/app-config/settings.ts).
public struct ServerSettingsVerifier: Sendable {
    /// Names the file's layout. It is signed with the payload, so a signature fits one layout only.
    public static let format = "listora-app-config/1"
    /// The app reads no file larger than this.
    public static let maximumFileSize = 16 * 1024

    private let publicKeys: [Data]

    /// `publicKeys`: the Ed25519 public keys the build trusts, 32 bytes each.
    public init(publicKeys: [Data]) {
        self.publicKeys = publicKeys
    }

    public func verify(_ file: Data) throws(ServerSettingsError) -> ServerSettings {
        guard file.count <= Self.maximumFileSize,
              let envelope = try? JSONDecoder().decode(Envelope.self, from: file),
              envelope.format == Self.format,
              let payload = Data(base64Encoded: envelope.payload),
              let signature = Data(base64Encoded: envelope.signature)
        else {
            throw .unreadable
        }
        let signed = Data("\(Self.format)\n".utf8) + payload
        let isSigned = publicKeys.contains { key in
            guard let key = try? Curve25519.Signing.PublicKey(rawRepresentation: key) else { return false }
            return key.isValidSignature(signature, for: signed)
        }
        guard isSigned else { throw .badSignature }
        return try ServerSettings(payload: payload)
    }

    private struct Envelope: Decodable {
        let format: String
        let payload: String
        let signature: String
    }
}

import Core
import CryptoKit
import Foundation
import Synchronization

/// Signs settings files for the tests the way the tool does (scripts/app-config/settings.ts).
/// The keys come from fixed seeds, the same ones the tool's tests use, so no private key is kept
/// in the repository and the fixture both sides read is signed by ``key``.
enum SettingsFile {
    static let seed = Data(repeating: 7, count: 32)
    static let otherSeed = Data(repeating: 9, count: 32)

    static func publicKey(seed: Data = seed) throws -> Data {
        try Curve25519.Signing.PrivateKey(rawRepresentation: seed).publicKey.rawRepresentation
    }

    /// What the fixture and most tests' files say.
    static func payload(
        sequence: Int = 12,
        api: String = "https://api.listora.example",
        media: String? = "https://media.listora.example",
        region: String = "us-east-1",
        pool: String = "us-east-1_AbCdEf123",
        client: String = "1example23456789",
        notice: String? = "Listora has moved. Sign in again to carry on.",
    ) -> [String: Any] {
        var payload: [String: Any] = [
            "sequence": sequence,
            "apiBaseURL": api,
            "signIn": ["region": region, "userPoolId": pool, "clientId": client],
        ]
        payload["mediaBaseURL"] = media
        payload["notice"] = notice
        return payload
    }

    /// A signed file saying `payload`.
    static func signed(
        _ payload: [String: Any] = payload(),
        seed: Data = seed,
        format: String = ServerSettingsVerifier.format,
    ) throws -> Data {
        let body = try JSONSerialization.data(withJSONObject: payload)
        let key = try Curve25519.Signing.PrivateKey(rawRepresentation: seed)
        let signature = try key.signature(for: Data("\(format)\n".utf8) + body)
        return try JSONSerialization.data(withJSONObject: [
            "format": format,
            "payload": body.base64EncodedString(),
            "signature": signature.base64EncodedString(),
        ])
    }

    /// `file` with its payload changed after signing.
    static func tampered(_ file: Data, _ change: (inout [String: Any]) -> Void) throws -> Data {
        var envelope = try JSONSerialization.jsonObject(with: file) as? [String: Any] ?? [:]
        let body = Data(base64Encoded: envelope["payload"] as? String ?? "") ?? Data()
        var payload = try JSONSerialization.jsonObject(with: body) as? [String: Any] ?? [:]
        change(&payload)
        envelope["payload"] = try JSONSerialization.data(withJSONObject: payload).base64EncodedString()
        return try JSONSerialization.data(withJSONObject: envelope)
    }
}

/// The addresses a discovery fetches from, each serving what a test puts there.
final class SettingsHost: Sendable {
    static let first = URL(string: "https://config.listora.example/prod.json") ?? URL(filePath: "/")
    static let second = URL(string: "https://spare.listora.example/prod.json") ?? URL(filePath: "/")

    private let files = Mutex<[URL: Data]>([:])
    private let fetched = Mutex<[URL]>([])
    /// Fetches wait here while a test holds them.
    private let held = Mutex<[CheckedContinuation<Void, Never>]?>(nil)

    /// Every fetch so far, in order.
    var fetches: [URL] {
        fetched.withLock { $0 }
    }

    func serve(_ file: Data?, at url: URL = SettingsHost.first) {
        files.withLock { $0[url] = file }
    }

    func fetch(_ url: URL) async -> Data? {
        fetched.withLock { $0.append(url) }
        await withCheckedContinuation { continuation in
            let isHeld = held.withLock { waiting in
                waiting?.append(continuation)
                return waiting != nil
            }
            if !isHeld {
                continuation.resume()
            }
        }
        return files.withLock { $0[url] }
    }

    /// Fetches from now on do not answer until ``release()``.
    func hold() {
        held.withLock { $0 = [] }
    }

    func release() {
        let waiting = held.withLock { waiting in
            defer { waiting = nil }
            return waiting ?? []
        }
        for continuation in waiting {
            continuation.resume()
        }
    }
}

/// A clock a test moves by hand.
final class SettingsClock: Sendable {
    private let time = Mutex(Date(timeIntervalSince1970: 1_800_000_000))

    var now: Date {
        time.withLock { $0 }
    }

    func advance(_ seconds: TimeInterval) {
        time.withLock { $0 += seconds }
    }
}

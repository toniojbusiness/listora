import CommonCrypto
import Foundation
import Security

/// The lock on a backup's zip: WinZip's AES-256 (the "AE-2" format), the password-protected zip
/// that 7-Zip, Keka, The Unarchiver, WinZip, and libarchive open without Listora.
///
/// Each file is locked on its own: a random 16-byte salt, a key derived from the password and
/// that salt (PBKDF2 with HMAC-SHA1, 1,000 rounds, as the format fixes them), AES-256 in counter
/// mode, and a 10-byte HMAC-SHA1 of the locked bytes so a wrong password or a damaged file is
/// refused. The format stores no checksum of the plain bytes (AE-2), so nothing about a file
/// but its name and size shows without the password.
struct ZipEncryption: Sendable {
    /// What the format fixes for AES-256.
    static let saltLength = 16
    static let verifierLength = 2
    static let authenticationLength = 10
    private static let keyLength = 32
    private static let rounds: UInt32 = 1000
    private static let blockLength = 16

    /// The bytes a locked file is longer by: its salt, the password check, and its HMAC.
    static let overhead = saltLength + verifierLength + authenticationLength

    let password: String
    /// A new salt for each file; tests give fixed ones.
    let makeSalt: @Sendable () throws(ZipFailure) -> [UInt8]

    init(password: String, makeSalt: @escaping @Sendable () throws(ZipFailure) -> [UInt8] = ZipEncryption.randomSalt) {
        self.password = password
        self.makeSalt = makeSalt
    }

    /// A file as the zip stores it: salt, password check, locked bytes, HMAC.
    func lock(_ plain: Data) throws(ZipFailure) -> Data {
        let salt = try makeSalt()
        guard salt.count == Self.saltLength else {
            throw .encryption("a salt must be \(Self.saltLength) bytes")
        }
        let keys = try Self.keys(password: password, salt: salt)
        let locked = try Self.counterMode(plain, key: keys.encryption)
        var stored = Data(capacity: plain.count + Self.overhead)
        stored.append(contentsOf: salt)
        stored.append(contentsOf: keys.verifier)
        stored.append(locked)
        stored.append(contentsOf: Self.authentication(of: locked, key: keys.authentication))
        return stored
    }

    /// A locked file's plain bytes; throws for a wrong password or bytes that were changed.
    static func unlock(_ stored: Data, password: String) throws(ZipFailure) -> Data {
        guard stored.count >= overhead else {
            throw .encryption("a locked file is at least \(overhead) bytes")
        }
        let bytes = [UInt8](stored)
        let keys = try keys(password: password, salt: Array(bytes[0 ..< saltLength]))
        guard Array(bytes[saltLength ..< saltLength + verifierLength]) == keys.verifier else {
            throw .wrongPassword
        }
        let locked = Data(bytes[(saltLength + verifierLength) ..< (bytes.count - authenticationLength)])
        guard authentication(of: locked, key: keys.authentication) == Array(bytes.suffix(authenticationLength)) else {
            throw .wrongPassword
        }
        return try counterMode(locked, key: keys.encryption)
    }

    static let randomSalt: @Sendable () throws(ZipFailure) -> [UInt8] = { () throws(ZipFailure) in
        var salt = [UInt8](repeating: 0, count: saltLength)
        guard SecRandomCopyBytes(kSecRandomDefault, salt.count, &salt) == errSecSuccess else {
            throw .encryption("the system gave no random bytes")
        }
        return salt
    }

    private struct Keys {
        let encryption: [UInt8]
        let authentication: [UInt8]
        let verifier: [UInt8]
    }

    /// The file's keys: PBKDF2 gives the AES key, the HMAC key, and two bytes that check the
    /// password, in that order.
    private static func keys(password: String, salt: [UInt8]) throws(ZipFailure) -> Keys {
        let passwordBytes = Array(password.utf8)
        var derived = [UInt8](repeating: 0, count: 2 * keyLength + verifierLength)
        let status = passwordBytes.withUnsafeBufferPointer { pointer in
            pointer.withMemoryRebound(to: CChar.self) { characters in
                CCKeyDerivationPBKDF(
                    CCPBKDFAlgorithm(kCCPBKDF2),
                    characters.baseAddress, characters.count,
                    salt, salt.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA1),
                    rounds,
                    &derived, derived.count,
                )
            }
        }
        guard status == kCCSuccess else {
            throw .encryption("the key could not be derived (\(status))")
        }
        return Keys(
            encryption: Array(derived[0 ..< keyLength]),
            authentication: Array(derived[keyLength ..< 2 * keyLength]),
            verifier: Array(derived[(2 * keyLength)...]),
        )
    }

    /// AES in counter mode as the format runs it: the counter starts at 1 and is written
    /// little-endian in a 16-byte block. Each counter block is encrypted, and the result is
    /// XORed onto the data, so locking and unlocking are the same operation.
    private static func counterMode(_ data: Data, key: [UInt8]) throws(ZipFailure) -> Data {
        guard !data.isEmpty else { return Data() }
        let blocks = (data.count + blockLength - 1) / blockLength
        var counters = [UInt8](repeating: 0, count: blocks * blockLength)
        for block in 0 ..< blocks {
            var counter = UInt64(block + 1).littleEndian
            withUnsafeBytes(of: &counter) { bytes in
                for (offset, byte) in bytes.enumerated() {
                    counters[block * blockLength + offset] = byte
                }
            }
        }
        var stream = [UInt8](repeating: 0, count: counters.count)
        var moved = 0
        let status = CCCrypt(
            CCOperation(kCCEncrypt), CCAlgorithm(kCCAlgorithmAES), CCOptions(kCCOptionECBMode),
            key, key.count, nil,
            counters, counters.count,
            &stream, stream.count, &moved,
        )
        guard status == kCCSuccess, moved == stream.count else {
            throw .encryption("the bytes could not be encrypted (\(status))")
        }
        var output = [UInt8](data)
        for index in output.indices {
            output[index] ^= stream[index]
        }
        return Data(output)
    }

    /// The first 10 bytes of the HMAC-SHA1 of the locked bytes.
    private static func authentication(of locked: Data, key: [UInt8]) -> [UInt8] {
        var mac = [UInt8](repeating: 0, count: Int(CC_SHA1_DIGEST_LENGTH))
        locked.withUnsafeBytes { bytes in
            CCHmac(CCHmacAlgorithm(kCCHmacAlgSHA1), key, key.count, bytes.baseAddress, bytes.count, &mac)
        }
        return Array(mac.prefix(authenticationLength))
    }
}

/// Why a zip could not be written or read.
enum ZipFailure: Error, Equatable {
    /// The file could not be written.
    case file(String)
    /// The lock could not be made.
    case encryption(String)
    /// The password does not open the file, or its bytes were changed.
    case wrongPassword
    /// The bytes are not a zip this code reads.
    case malformed(String)
}

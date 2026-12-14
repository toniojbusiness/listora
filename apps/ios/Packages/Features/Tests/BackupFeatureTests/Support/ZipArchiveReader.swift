import Foundation
@testable import BackupFeature

/// Reads a zip back, for the tests: its entries from the central directory (Zip64 included),
/// each one's plain bytes, inflated and unlocked with the password when it is locked. It reads
/// what any unzip tool reads, so a test that opens a backup with it opens it the way a seller
/// would without Listora; `fixtures/` holds a zip another tool locked, which this reads too.
struct ZipArchiveReader {
    struct Entry: Equatable {
        let path: String
        let isEncrypted: Bool
        /// The method in the entry's header: 0 stored, 8 deflated, 99 AES.
        let method: UInt16
        /// The method of the bytes themselves; differs from `method` for a locked entry.
        let actualMethod: UInt16
        let checksum: UInt32
        let storedSize: UInt64
        let plainSize: UInt64
        let offset: UInt64
        let usesZip64: Bool
    }

    let entries: [Entry]
    /// True when the archive ends with the Zip64 records.
    let isZip64: Bool
    private let bytes: [UInt8]

    init(url: URL) throws {
        try self.init(data: Data(contentsOf: url))
    }

    init(data: Data) throws {
        let bytes = [UInt8](data)
        self.bytes = bytes
        guard let end = Self.lastIndex(of: 0x0605_4B50, in: bytes) else {
            throw ZipFailure.malformed("no end of central directory")
        }
        var count = UInt64(Self.u16(bytes, end + 10))
        var directoryOffset = UInt64(Self.u32(bytes, end + 16))
        var zip64 = false
        if end >= 20, Self.u32(bytes, end - 20) == 0x0706_4B50 {
            let record = Int(Self.u64(bytes, end - 20 + 8))
            guard Self.u32(bytes, record) == 0x0606_4B50 else {
                throw ZipFailure.malformed("the Zip64 locator points at no Zip64 record")
            }
            zip64 = true
            count = Self.u64(bytes, record + 32)
            directoryOffset = Self.u64(bytes, record + 48)
        }
        isZip64 = zip64

        var entries: [Entry] = []
        var position = Int(directoryOffset)
        for _ in 0 ..< count {
            let (entry, next) = try Self.directoryEntry(bytes, position)
            entries.append(entry)
            position = next
        }
        self.entries = entries
    }

    /// The central directory entry at `position`, and where the next one starts.
    private static func directoryEntry(_ bytes: [UInt8], _ position: Int) throws -> (entry: Entry, next: Int) {
        guard u32(bytes, position) == 0x0201_4B50 else {
            throw ZipFailure.malformed("a central directory entry does not start where it should")
        }
        let method = u16(bytes, position + 10)
        let nameStart = position + 46
        let nameEnd = nameStart + Int(u16(bytes, position + 28))
        let extraEnd = nameEnd + Int(u16(bytes, position + 30))
        var offset = UInt64(u32(bytes, position + 42))
        var actualMethod = method
        var usesZip64 = false
        // The extra fields: a Zip64 one holds an offset past the old limit, the AES one the real method.
        var field = nameEnd
        while field + 4 <= extraEnd {
            let kind = u16(bytes, field)
            if kind == 0x0001, offset == UInt64(UInt32.max) {
                offset = u64(bytes, field + 4)
                usesZip64 = true
            }
            if kind == 0x9901 {
                actualMethod = u16(bytes, field + 4 + 5)
            }
            field += 4 + Int(u16(bytes, field + 2))
        }
        let entry = Entry(
            path: String(validating: bytes[nameStart ..< nameEnd], as: UTF8.self) ?? "",
            isEncrypted: u16(bytes, position + 8) & 1 == 1,
            method: method,
            actualMethod: actualMethod,
            checksum: u32(bytes, position + 16),
            storedSize: UInt64(u32(bytes, position + 20)),
            plainSize: UInt64(u32(bytes, position + 24)),
            offset: offset,
            usesZip64: usesZip64,
        )
        return (entry, extraEnd + Int(u16(bytes, position + 32)))
    }

    var paths: [String] {
        entries.map(\.path)
    }

    /// The entry's bytes as the zip stores them: locked and deflated, as they sit in the file.
    func storedBytes(of path: String) throws -> Data {
        guard let entry = entries.first(where: { $0.path == path }) else {
            throw ZipFailure.malformed("the zip has no \(path)")
        }
        let header = Int(entry.offset)
        guard Self.u32(bytes, header) == 0x0403_4B50 else {
            throw ZipFailure.malformed("\(path) has no local header where the directory says")
        }
        let start = header + 30 + Int(Self.u16(bytes, header + 26)) + Int(Self.u16(bytes, header + 28))
        return Data(bytes[start ..< (start + Int(entry.storedSize))])
    }

    /// The entry's plain bytes. A locked entry needs its password; a wrong one throws
    /// ``ZipFailure/wrongPassword``.
    func contents(of path: String, password: String? = nil) throws -> Data {
        guard let entry = entries.first(where: { $0.path == path }) else {
            throw ZipFailure.malformed("the zip has no \(path)")
        }
        var body = try storedBytes(of: path)
        if entry.isEncrypted {
            guard let password else { throw ZipFailure.wrongPassword }
            body = try ZipEncryption.unlock(body, password: password)
        }
        if entry.actualMethod == 8 {
            body = try (body as NSData).decompressed(using: .zlib) as Data
        }
        guard UInt64(body.count) == entry.plainSize else {
            throw ZipFailure.malformed("\(path) is not the size the directory says")
        }
        if !entry.isEncrypted, CRC32.checksum(body) != entry.checksum {
            throw ZipFailure.malformed("\(path) does not match its checksum")
        }
        return body
    }

    func text(of path: String, password: String? = nil) throws -> String {
        // Every byte as it is: a sheet's byte order mark is part of what a spreadsheet app reads.
        try String(validating: [UInt8](contents(of: path, password: password)), as: UTF8.self) ?? ""
    }

    private static func lastIndex(of signature: UInt32, in bytes: [UInt8]) -> Int? {
        guard bytes.count >= 22 else { return nil }
        return stride(from: bytes.count - 22, through: 0, by: -1).first { u32(bytes, $0) == signature }
    }

    private static func u16(_ bytes: [UInt8], _ index: Int) -> UInt16 {
        UInt16(bytes[index]) | UInt16(bytes[index + 1]) << 8
    }

    private static func u32(_ bytes: [UInt8], _ index: Int) -> UInt32 {
        UInt32(u16(bytes, index)) | UInt32(u16(bytes, index + 2)) << 16
    }

    private static func u64(_ bytes: [UInt8], _ index: Int) -> UInt64 {
        UInt64(u32(bytes, index)) | UInt64(u32(bytes, index + 4)) << 32
    }
}

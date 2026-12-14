import Foundation

/// Writes a zip file, one entry after another, straight to disk: a backup with thousands of
/// photos never sits in memory.
///
/// The zip is the plain standard: text files are deflated when that makes them smaller, photos
/// are stored as they are (a JPEG does not shrink), names are UTF-8, and an archive past 4 GB
/// or 65,535 files gets the Zip64 records every current unzip tool reads. With an
/// ``ZipEncryption`` every entry is locked with the password (AES-256); the names stay
/// readable, as in every password-protected zip, so a name must say nothing private.
///
/// Add entries, then call ``finish()``. A writer that was not finished leaves a file no tool
/// opens, so the caller writes to a temporary place and moves the finished file.
final class ZipArchiveWriter {
    /// When an archive needs the Zip64 records; tests lower them to exercise that path.
    struct Limits: Sendable {
        var offset: UInt64 = 0xFFFF_FFFF
        var entries: Int = 0xFFFF

        static let standard = Limits()
    }

    private struct Entry {
        let name: [UInt8]
        let method: UInt16
        let actualMethod: UInt16
        let checksum: UInt32
        let storedSize: UInt32
        let plainSize: UInt32
        let offset: UInt64
        let time: UInt16
        let date: UInt16
    }

    private let handle: FileHandle
    private let encryption: ZipEncryption?
    private let limits: Limits
    private let calendar: Calendar
    private var entries: [Entry] = []
    private var names: Set<String> = []
    private var offset: UInt64 = 0
    private var isFinished = false

    /// The bytes written so far.
    var byteCount: UInt64 {
        offset
    }

    /// Starts a zip at `url`, replacing any file there.
    init(
        url: URL,
        encryption: ZipEncryption? = nil,
        limits: Limits = .standard,
        calendar: Calendar = .current,
    ) throws(ZipFailure) {
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            throw .file("the file could not be made")
        }
        do {
            handle = try FileHandle(forWritingTo: url)
        } catch {
            throw .file(error.localizedDescription)
        }
        self.encryption = encryption
        self.limits = limits
        self.calendar = calendar
    }

    /// Adds a file at `path` (`Photos/Client 1/JR044/1.jpg`). `compresses` deflates it when that
    /// makes it smaller; leave it off for photos.
    func add(path: String, data: Data, modified: Date, compresses: Bool = false) throws(ZipFailure) {
        guard !isFinished else { throw .file("the zip is already finished") }
        guard Self.isEntryPath(path) else { throw .file("not a path a zip may hold: \(path)") }
        guard names.insert(path).inserted else { throw .file("the zip already has \(path)") }
        let name = Array(path.utf8)
        guard name.count <= Int(UInt16.max) else { throw .file("the name is too long: \(path)") }

        let (body, actualMethod) = try stored(data, compresses: compresses)
        guard let storedSize = UInt32(exactly: body.count), let plainSize = UInt32(exactly: data.count) else {
            throw .file("\(path) is larger than a zip entry written here may be")
        }
        let (time, date) = dosTimestamp(modified)
        let entry = Entry(
            name: name,
            method: encryption == nil ? actualMethod : Method.aes,
            actualMethod: actualMethod,
            // AES entries carry no checksum of the plain bytes (AE-2): their HMAC checks them.
            checksum: encryption == nil ? CRC32.checksum(data) : 0,
            storedSize: storedSize,
            plainSize: plainSize,
            offset: offset,
            time: time,
            date: date,
        )

        try write(localHeader(entry))
        try write(body)
        entries.append(entry)
    }

    /// The bytes an entry is stored as: deflated when asked and smaller, then locked.
    private func stored(_ data: Data, compresses: Bool) throws(ZipFailure) -> (body: Data, method: UInt16) {
        var body = data
        var method = Method.stored
        if compresses, let deflated = try? (data as NSData).compressed(using: .zlib) as Data,
           deflated.count < data.count
        {
            body = deflated
            method = Method.deflated
        }
        if let encryption {
            body = try encryption.lock(body)
        }
        return (body, method)
    }

    /// Writes the directory that makes the file a zip, and closes it.
    func finish() throws(ZipFailure) {
        guard !isFinished else { return }
        let directoryOffset = offset
        var directory = ByteBuffer()
        for entry in entries {
            directory.put(directoryRecord(entry))
        }
        try write(directory.data)
        try write(endRecords(directoryOffset: directoryOffset, directorySize: offset - directoryOffset))
        do {
            try handle.synchronize()
            try handle.close()
        } catch {
            throw .file(error.localizedDescription)
        }
        isFinished = true
    }

    /// The header that sits before an entry's bytes.
    private func localHeader(_ entry: Entry) -> Data {
        var header = ByteBuffer()
        header.put(UInt32(0x0403_4B50))
        header.put(versionNeeded(entry, zip64: false))
        header.put(flags)
        header.put(entry.method)
        header.put(entry.time)
        header.put(entry.date)
        header.put(entry.checksum)
        header.put(entry.storedSize)
        header.put(entry.plainSize)
        header.put(UInt16(entry.name.count))
        let extra = aesExtra(entry)
        header.put(UInt16(extra.count))
        header.put(entry.name)
        header.put(extra)
        return header.data
    }

    /// An entry's record in the central directory. One that starts past the old limit carries
    /// its place in a Zip64 field.
    private func directoryRecord(_ entry: Entry) -> [UInt8] {
        let needsZip64 = entry.offset >= limits.offset
        var extra: [UInt8] = []
        if needsZip64 {
            var zip64 = ByteBuffer()
            zip64.put(UInt16(0x0001))
            zip64.put(UInt16(8))
            zip64.put(entry.offset)
            extra += zip64.bytes
        }
        extra += aesExtra(entry)
        var record = ByteBuffer()
        record.put(UInt32(0x0201_4B50))
        record.put(Self.madeBy)
        record.put(versionNeeded(entry, zip64: needsZip64))
        record.put(flags)
        record.put(entry.method)
        record.put(entry.time)
        record.put(entry.date)
        record.put(entry.checksum)
        record.put(entry.storedSize)
        record.put(entry.plainSize)
        record.put(UInt16(entry.name.count))
        record.put(UInt16(extra.count))
        record.put(UInt16(0)) // comment
        record.put(UInt16(0)) // disk
        record.put(UInt16(0)) // internal attributes
        record.put(UInt32(0o100644) << 16) // a regular file, rw-r--r--
        record.put(needsZip64 ? UInt32.max : UInt32(truncatingIfNeeded: entry.offset))
        record.put(entry.name)
        record.put(extra)
        return record.bytes
    }

    /// The records that end the zip: the Zip64 ones when the archive is past the old limits,
    /// then the end of the central directory.
    private func endRecords(directoryOffset: UInt64, directorySize: UInt64) -> Data {
        var end = ByteBuffer()
        let zip64 = entries.count > limits.entries
            || directoryOffset >= limits.offset
            || directorySize >= limits.offset
        if zip64 {
            let recordOffset = offset
            end.put(UInt32(0x0606_4B50))
            end.put(UInt64(44)) // the record's size after this field
            end.put(Self.madeBy)
            end.put(UInt16(45))
            end.put(UInt32(0)) // this disk
            end.put(UInt32(0)) // the directory's disk
            end.put(UInt64(entries.count))
            end.put(UInt64(entries.count))
            end.put(directorySize)
            end.put(directoryOffset)
            end.put(UInt32(0x0706_4B50))
            end.put(UInt32(0)) // the record's disk
            end.put(recordOffset)
            end.put(UInt32(1)) // disks
        }
        end.put(UInt32(0x0605_4B50))
        end.put(UInt16(0))
        end.put(UInt16(0))
        end.put(zip64 ? UInt16.max : UInt16(truncatingIfNeeded: entries.count))
        end.put(zip64 ? UInt16.max : UInt16(truncatingIfNeeded: entries.count))
        end.put(zip64 ? UInt32.max : UInt32(truncatingIfNeeded: directorySize))
        end.put(zip64 ? UInt32.max : UInt32(truncatingIfNeeded: directoryOffset))
        end.put(UInt16(0)) // comment
        return end.data
    }

    /// Made by Unix (3), so each entry's permissions are read; version 6.3.
    private static let madeBy = UInt16(3 << 8 | 63)

    deinit {
        try? handle.close()
    }

    private enum Method {
        static let stored: UInt16 = 0
        static let deflated: UInt16 = 8
        /// The entry is AES-encrypted; its real method is in the AES extra field.
        static let aes: UInt16 = 99
    }

    /// Bit 11: names are UTF-8. Bit 0: the entry is encrypted.
    private var flags: UInt16 {
        encryption == nil ? 0x0800 : 0x0801
    }

    private func versionNeeded(_ entry: Entry, zip64: Bool) -> UInt16 {
        if encryption != nil {
            return 51
        }
        if zip64 {
            return 45
        }
        return entry.actualMethod == Method.deflated ? 20 : 10
    }

    /// The AES extra field: format AE-2, vendor "AE", strength 3 (256 bits), the real method.
    private func aesExtra(_ entry: Entry) -> [UInt8] {
        guard encryption != nil else { return [] }
        var extra = ByteBuffer()
        extra.put(UInt16(0x9901))
        extra.put(UInt16(7))
        extra.put(UInt16(2))
        extra.put([UInt8(ascii: "A"), UInt8(ascii: "E")])
        extra.put([UInt8(3)])
        extra.put(entry.actualMethod)
        return extra.bytes
    }

    private func write(_ data: Data) throws(ZipFailure) {
        do {
            try handle.write(contentsOf: data)
        } catch {
            throw .file(error.localizedDescription)
        }
        offset += UInt64(data.count)
    }

    /// The time as a zip keeps it: local time, in two-second steps, from 1980.
    private func dosTimestamp(_ date: Date) -> (time: UInt16, date: UInt16) {
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let year = min(max((parts.year ?? 1980) - 1980, 0), 127)
        let time = (parts.hour ?? 0) << 11 | (parts.minute ?? 0) << 5 | (parts.second ?? 0) / 2
        let day = year << 9 | (parts.month ?? 1) << 5 | (parts.day ?? 1)
        return (UInt16(truncatingIfNeeded: time), UInt16(truncatingIfNeeded: day))
    }

    /// A relative path with no empty, `.`, or `..` part, no backslash, and no control character.
    static func isEntryPath(_ path: String) -> Bool {
        guard !path.isEmpty, !path.contains("\\"),
              !path.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7F }) else { return false }
        return path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { part in
            !part.isEmpty && part != "." && part != ".."
        }
    }
}

/// Bytes in the little-endian order a zip is written in.
struct ByteBuffer {
    private(set) var bytes: [UInt8] = []

    var data: Data {
        Data(bytes)
    }

    mutating func put(_ value: some FixedWidthInteger) {
        withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
    }

    mutating func put(_ more: [UInt8]) {
        bytes.append(contentsOf: more)
    }
}

/// The CRC-32 a zip keeps for each unlocked file.
enum CRC32 {
    private static let table: [UInt32] = (0 ..< 256).map { index in
        var value = UInt32(index)
        for _ in 0 ..< 8 {
            value = value & 1 == 1 ? 0xEDB8_8320 ^ (value >> 1) : value >> 1
        }
        return value
    }

    static func checksum(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in data {
            crc = table[Int((crc ^ UInt32(byte)) & 0xFF)] ^ (crc >> 8)
        }
        return crc ^ 0xFFFF_FFFF
    }
}

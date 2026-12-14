import Foundation
import Testing
@testable import BackupFeature

/// The zip a backup is written as: read back the way any unzip tool reads it.
struct ZipArchiveWriterTests {
    private let scratch = Scratch()
    private let when = Date(timeIntervalSince1970: 1_797_200_000)
    private let sheet = Data(
        ("\u{FEFF}Client,Code,Title\r\n" + String(repeating: "Client 1,ZQ001,Invented linen shirt\r\n", count: 200))
            .utf8,
    )
    private let photo = Sample.photoBytes(3, count: 50000)

    private func write(
        _ name: String,
        encryption: ZipEncryption? = nil,
        limits: ZipArchiveWriter.Limits = .standard,
    ) throws -> ZipArchiveReader {
        let url = scratch.directory.appending(path: name)
        let writer = try ZipArchiveWriter(url: url, encryption: encryption, limits: limits)
        try writer.add(path: "Read me.txt", data: Data("Listora backup\r\n".utf8), modified: when, compresses: true)
        try writer.add(path: "Items.csv", data: sheet, modified: when, compresses: true)
        try writer.add(path: "Photos/Client 1/ZQ001/1.jpg", data: photo, modified: when)
        try writer.add(path: "Photos/My own/Robe d’été 紅 d4e5f6/1.jpg", data: photo, modified: when)
        try writer.add(path: "Empty.txt", data: Data(), modified: when, compresses: true)
        try writer.finish()
        let size = try #require(BackupBuilder.fileSize(at: url))
        #expect(UInt64(size) == writer.byteCount)
        return try ZipArchiveReader(url: url)
    }

    @Test
    func `a plain zip holds every file as it was, with its checksum`() throws {
        let zip = try write("plain.zip")
        #expect(zip.paths == [
            "Read me.txt",
            "Items.csv",
            "Photos/Client 1/ZQ001/1.jpg",
            "Photos/My own/Robe d’été 紅 d4e5f6/1.jpg",
            "Empty.txt",
        ])
        #expect(try zip.contents(of: "Items.csv") == sheet)
        #expect(try zip.contents(of: "Photos/My own/Robe d’été 紅 d4e5f6/1.jpg") == photo)
        #expect(try zip.contents(of: "Empty.txt").isEmpty)
        #expect(zip.entries.allSatisfy { !$0.isEncrypted })
        #expect(!zip.isZip64)
    }

    @Test
    func `a sheet is deflated and a photo is stored as it is`() throws {
        let zip = try write("plain.zip")
        let sheetEntry = try #require(zip.entries.first { $0.path == "Items.csv" })
        #expect(sheetEntry.method == 8)
        #expect(sheetEntry.storedSize < sheetEntry.plainSize)
        let photoEntry = try #require(zip.entries.first { $0.path == "Photos/Client 1/ZQ001/1.jpg" })
        #expect(photoEntry.method == 0)
        #expect(photoEntry.storedSize == UInt64(photo.count))
        // Text too short to shrink is stored.
        #expect(zip.entries.first { $0.path == "Read me.txt" }?.method == 0)
    }

    @Test
    func `a locked zip opens with its password and with no other`() throws {
        let zip = try write("locked.zip", encryption: ZipEncryption(password: Sample.password))
        #expect(try zip.contents(of: "Items.csv", password: Sample.password) == sheet)
        #expect(try zip.contents(of: "Photos/Client 1/ZQ001/1.jpg", password: Sample.password) == photo)
        #expect(try zip.contents(of: "Empty.txt", password: Sample.password).isEmpty)
        for wrong in ["correct horse 9", "Correct horse 9!", "", "correct horse 9! "] {
            #expect(throws: ZipFailure.wrongPassword) {
                try zip.contents(of: "Items.csv", password: wrong)
            }
        }
        #expect(throws: ZipFailure.wrongPassword) {
            try zip.contents(of: "Items.csv")
        }
    }

    @Test
    func `a locked zip is the standard AES-256 zip, and shows nothing of a file but its name and size`() throws {
        let zip = try write("locked.zip", encryption: ZipEncryption(password: Sample.password))
        for entry in zip.entries {
            #expect(entry.isEncrypted)
            // Method 99 with the AES extra field; no checksum of the plain bytes (AE-2).
            #expect(entry.method == 99)
            #expect(entry.checksum == 0)
            let overhead = UInt64(ZipEncryption.overhead)
            #expect(entry.storedSize >= overhead)
        }
        #expect(zip.entries.first { $0.path == "Items.csv" }?.actualMethod == 8)
        let raw = try Data(contentsOf: scratch.directory.appending(path: "locked.zip"))
        #expect(raw.range(of: Data("Invented linen shirt".utf8)) == nil)
        #expect(raw.range(of: Data("Listora backup".utf8)) == nil)
        #expect(raw.range(of: photo.prefix(64)) == nil)
        // The names stay readable, as in every password-protected zip.
        #expect(raw.range(of: Data("Photos/Client 1/ZQ001/1.jpg".utf8)) != nil)
    }

    @Test
    func `each locked file has a salt of its own`() throws {
        let zip = try write("locked.zip", encryption: ZipEncryption(password: Sample.password))
        let first = try zip.storedBytes(of: "Photos/Client 1/ZQ001/1.jpg")
        let second = try zip.storedBytes(of: "Photos/My own/Robe d’été 紅 d4e5f6/1.jpg")
        #expect(first.prefix(ZipEncryption.saltLength) != second.prefix(ZipEncryption.saltLength))
        #expect(first != second)
    }

    @Test
    func `a changed byte of a locked file is refused`() throws {
        let lock = ZipEncryption(password: Sample.password)
        var stored = try lock.lock(Data("Invented words".utf8))
        stored[ZipEncryption.saltLength + ZipEncryption.verifierLength] ^= 1
        #expect(throws: ZipFailure.wrongPassword) {
            try ZipEncryption.unlock(stored, password: Sample.password)
        }
    }

    /// The bytes libarchive's bsdtar opens: this vector was written by this code and opened with
    /// `bsdtar -xf --passphrase` (libarchive 3.7.4) before it was pinned here.
    @Test
    func `locks a file to the bytes the format fixes`() throws {
        let lock = ZipEncryption(password: "fixture password 1", makeSalt: { () throws(ZipFailure) in Array(0 ..< 16) })
        let stored = try lock.lock(Data("Listora backup, invented words.".utf8))
        #expect(stored.map { String(format: "%02x", $0) }.joined() ==
            "000102030405060708090a0b0c0d0e0f378e1670cdf35160dbb7b51b1ce42a11b255cd7aef2ab4c7"
            + "4bd5915a225dea308e8825761d7f08c6f14e8f")
    }

    /// A zip another tool locked: `bsdtar -a -cf reference.zip --options zip:encryption=aes256
    /// --passphrase 'fixture password 1' Sheet.csv Note.txt` (libarchive 3.7.4). Reading it shows
    /// the lock here is the standard one, not one only this code understands.
    @Test
    func `opens a zip that another tool locked`() throws {
        let data = try #require(Data(base64Encoded: Self.referenceZip))
        let zip = try ZipArchiveReader(data: data)
        #expect(zip.paths == ["Sheet.csv", "Note.txt"])
        #expect(try zip.text(of: "Sheet.csv", password: "fixture password 1") == "Client,Code\r\nClient 1,JR001\r\n")
        #expect(try zip.text(of: "Note.txt", password: "fixture password 1") == "An invented note for the fixture.\n")
        #expect(throws: ZipFailure.wrongPassword) {
            try zip.contents(of: "Note.txt", password: "fixture password 2")
        }
    }

    @Test(arguments: [false, true])
    func `an archive past the old limits gets the Zip64 records`(locked: Bool) throws {
        let zip = try write(
            locked ? "locked64.zip" : "plain64.zip",
            encryption: locked ? ZipEncryption(password: Sample.password) : nil,
            limits: .init(offset: 1000, entries: 2),
        )
        #expect(zip.isZip64)
        #expect(zip.paths.count == 5)
        // The entries past the limit carry their place in the Zip64 field.
        #expect(zip.entries.last?.usesZip64 == true)
        #expect(zip.entries.first?.usesZip64 == false)
        let password = locked ? Sample.password : nil
        #expect(try zip.contents(of: "Items.csv", password: password) == sheet)
        #expect(try zip.contents(of: "Photos/My own/Robe d’été 紅 d4e5f6/1.jpg", password: password) == photo)
        #expect(try zip.contents(of: "Empty.txt", password: password).isEmpty)
    }

    @Test
    func `refuses a path that would leave the zip, and a name used twice`() throws {
        let writer = try ZipArchiveWriter(url: scratch.directory.appending(path: "paths.zip"))
        for path in [
            "",
            "/Items.csv",
            "../Items.csv",
            "Photos/../Items.csv",
            "Photos//1.jpg",
            "Photos\\1.jpg",
            "a\nb",
        ] {
            #expect(throws: ZipFailure.self) {
                try writer.add(path: path, data: Data(), modified: when)
            }
        }
        try writer.add(path: "Items.csv", data: Data(), modified: when)
        #expect(throws: ZipFailure.self) {
            try writer.add(path: "Items.csv", data: Data(), modified: when)
        }
        try writer.finish()
        #expect(throws: ZipFailure.self) {
            try writer.add(path: "Late.csv", data: Data(), modified: when)
        }
        #expect(try ZipArchiveReader(url: scratch.directory.appending(path: "paths.zip")).paths == ["Items.csv"])
    }

    @Test
    func `the checksum is the zip's CRC-32`() {
        #expect(CRC32.checksum(Data("123456789".utf8)) == 0xCBF4_3926)
        #expect(CRC32.checksum(Data()) == 0)
    }

    private static let referenceZip =
        "UEsDBBQACQBjADSqjV0AAAAAAAAAAAAAAAAJACsAU2hlZXQuY3N2dXgLAAEE9wEAAAQAAAAAAZkHAAEAQUUDCABVVA0AB/R7H2v0"
            + "ex9r9Hsfa28xfxv1kxJYyj2C63ml1R7sgEjUNnyCqlTefddOi42qs6jyn988hnvOXcpaInV4ajPPmlRjHtBQSwcIBrnY8zcAAAAd"
            + "AAAAUEsDBBQACQBjADSqjV0AAAAAAAAAAAAAAAAIACsATm90ZS50eHR1eAsAAQT3AQAABAAAAAABmQcAAQBBRQMIAFVUDQAH9Hsf"
            + "a/R7H2v0ex9r7Wnk6USH3OngKYz2gspf6cg0SJAGblhPzDpUkdLqHFzmEcEtQiT26hw9E78H84unbOHF7mf7gyDAF5NZ8fZQSwcI"
            + "/zTf2j4AAAAiAAAAUEsBAhQDFAAJAGMANKqNXQa52PM3AAAAHQAAAAkAIwAAAAAAAAAAAKSBAAAAAFNoZWV0LmNzdnV4CwABBPcB"
            + "AAAEAAAAAAGZBwABAEFFAwgAVVQFAAH0ex9rUEsBAhQDFAAJAGMANKqNXf8039o+AAAAIgAAAAgAIwAAAAAAAAAAAKSBmQAAAE5v"
            + "dGUudHh0dXgLAAEE9wEAAAQAAAAAAZkHAAEAQUUDCABVVAUAAfR7H2tQSwUGAAAAAAIAAgCzAAAAOAEAAAAA"
}

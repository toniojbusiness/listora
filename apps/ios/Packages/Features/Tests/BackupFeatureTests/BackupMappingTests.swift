import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import BackupFeature

struct BackupMappingTests {
    private func backup(photoURL: String) -> Components.Schemas.Backup {
        Components.Schemas.Backup(
            fileName: "Listora full backup 2026-12-13.zip",
            madeOn: "2026-12-13",
            files: [.init(name: "Items.csv", content: Sample.itemsSheet, rowCount: 1)],
            photos: [
                .init(
                    path: "Photos/Client 1/ZQ001/1.jpg",
                    url: photoURL,
                    byteSize: 4096,
                    sha256: String(repeating: "ab", count: 32),
                ),
            ],
            photoCount: 1,
            agreementPages: [
                .init(
                    path: "Agreements/Client 1/Page 1.jpg",
                    clientId: "019b1f2e-7c3a-7d4e-9f10-a1b2c3d4e5f6",
                    pageId: "019b1f2e-7c3a-7d4e-9f10-000000000001",
                    byteSize: 2048,
                    sha256: String(repeating: "cd", count: 32),
                ),
            ],
        )
    }

    @Test
    func `reads the contract's backup: its name, its files, and its photos`() throws {
        let contents = try BackupContents(backup(photoURL: "https://media.example.com/public/abc/listing.jpg"))
        #expect(contents.fileName == "Listora full backup 2026-12-13.zip")
        #expect(contents.files == [BackupTextFile(name: "Items.csv", content: Sample.itemsSheet)])
        #expect(contents.photos == [
            BackupPhoto(
                path: "Photos/Client 1/ZQ001/1.jpg",
                url: URL(string: "https://media.example.com/public/abc/listing.jpg") ?? URL(filePath: "/"),
                byteSize: 4096,
                sha256: String(repeating: "ab", count: 32),
            ),
        ])
    }

    @Test
    func `reads the pages of the clients' signed agreements: where each goes and which page to read`() throws {
        let contents = try BackupContents(backup(photoURL: "https://media.example.com/public/abc/listing.jpg"))
        #expect(contents.agreementPages == [
            BackupAgreementPage(
                path: "Agreements/Client 1/Page 1.jpg",
                clientID: "019b1f2e-7c3a-7d4e-9f10-a1b2c3d4e5f6",
                pageID: "019b1f2e-7c3a-7d4e-9f10-000000000001",
                byteSize: 2048,
                sha256: String(repeating: "cd", count: 32),
            ),
        ])
    }

    @Test(arguments: ["", "not a url", "file:///etc/passwd", "ftp://media.example.com/a.jpg"])
    func `refuses a photo whose address is not a web address`(address: String) {
        #expect(throws: APIFailure.self) {
            try BackupContents(backup(photoURL: address))
        }
    }

    @Test
    func `a photo is the file the server named only with its size and checksum`() {
        let sample = Sample.photo("Photos/Client 1/ZQ001/1.jpg", seed: 1)
        #expect(sample.photo.matches(sample.bytes))
        #expect(!sample.photo.matches(sample.bytes.dropLast()))
        #expect(!sample.photo.matches(Sample.photoBytes(2)))
    }
}

import Foundation

/// Which backup: the small one to email, or the full one to lock and save
/// (docs/features/backups.md).
public enum BackupKind: String, CaseIterable, Sendable {
    /// The records under client numbers and codes only. No password: it holds nobody's details.
    case small
    /// Everything, with the clients' details and the photos, locked with the seller's password.
    case full
}

/// A backup as the server writes it: the files of one zip, and the photos and the pages of the
/// clients' signed agreements to add to it. The app makes the zip, so a locked backup's password
/// never leaves the device.
struct BackupContents: Equatable, Sendable {
    /// The name to save the zip as: `Listora full backup 2026-12-13.zip`.
    var fileName: String
    /// The sheets and the note, in the order a reader opens them.
    var files: [BackupTextFile]
    /// The photos to add; none in the small backup.
    var photos: [BackupPhoto]
    /// The pages of the clients' signed agreements to add; none in the small backup, ever.
    var agreementPages: [BackupAgreementPage] = []
}

/// One sheet or note of a backup.
struct BackupTextFile: Equatable, Sendable {
    var name: String
    var content: String
}

/// One photo of a full backup: where it goes in the zip, and where it is read from.
struct BackupPhoto: Equatable, Sendable {
    /// `Photos/Client 1/JR044/1.jpg`: a client by number, an item by its code, never a name.
    var path: String
    var url: URL
    var byteSize: Int
    /// Lowercase hex SHA-256 of the file.
    var sha256: String
}

/// One page of a client's signed agreement in a full backup (docs/features/clients.md): where it
/// goes in the zip, and which page to read. It has no address: the file is read signed in, one
/// page at a time, straight into the locked zip, and is never written to this device unlocked.
struct BackupAgreementPage: Equatable, Sendable {
    /// `Agreements/Client 1/Page 1.jpg`: a client by number, never a name.
    var path: String
    var clientID: String
    var pageID: String
    var byteSize: Int
    /// Lowercase hex SHA-256 of the file.
    var sha256: String
}

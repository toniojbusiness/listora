import Foundation
import GRDB

/// What the Add Item tab keeps about "Listing for" on this iPhone: the seller's choice, which
/// stays until they switch, and the clients and pickups last read from Listora, so the choice can
/// be made and changed with no internet. One row.
struct ListingForRecord: Codable, Equatable, Sendable, FetchableRecord, PersistableRecord {
    static let databaseTableName = "listingFor"
    /// The key of the only row.
    static let key = 1

    var id = ListingForRecord.key
    /// Whose new items are; nil until the seller has chosen.
    var choice: ListingOwner?
    /// The account's clients as last read, by number.
    var clients: [ListingClient] = []
    /// Each client's pickups as last read, the newest day first, by the client's id.
    var pickups: [String: [ListingPickup]] = [:]
    /// When ``clients`` was read from Listora; nil when it never was.
    var clientsReadAt: Date?
}

extension DraftDatabase {
    /// Whose a draft, a batch, and a removed draft's item are, the code the server gave, and the
    /// "Listing for" choice with the clients it is made from. Registered after v6, never changed.
    static func registerListingForMigration(in migrator: inout DatabaseMigrator) {
        migrator.registerMigration("v7: listing for a client") { db in
            try db.alter(table: DraftRecord.databaseTableName) { table in
                table.add(column: "owner", .jsonText)
                table.add(column: "ownerSynced", .boolean).notNull().defaults(to: false)
                table.add(column: "ownerRefused", .boolean).notNull().defaults(to: false)
                table.add(column: "clientCode", .text)
            }
            try db.alter(table: BatchRecord.databaseTableName) { table in
                table.add(column: "owner", .jsonText)
            }
            try db.alter(table: ServerDeletionRecord.databaseTableName) { table in
                table.add(column: "owner", .jsonText)
            }
            try db.create(table: ListingForRecord.databaseTableName) { table in
                table.primaryKey("id", .integer)
                table.column("choice", .jsonText)
                table.column("clients", .jsonText).notNull()
                table.column("pickups", .jsonText).notNull()
                table.column("clientsReadAt", .datetime)
            }
        }
    }
}

/// "Listing for" on the device: the kept choice, and changing whose a draft or a batch is while
/// that can still be said here.
extension DraftStore {
    /// The kept choice and clients; an empty record before anything was kept.
    func listingFor() throws -> ListingForRecord {
        try writer.read { db in try ListingForRecord.fetchOne(db, key: ListingForRecord.key) } ?? ListingForRecord()
    }

    /// Applies `change` to the kept choice and clients, and returns them as they are now.
    @discardableResult
    func updateListingFor(_ change: @escaping @Sendable (inout ListingForRecord) -> Void) throws -> ListingForRecord {
        try writer.write { db in
            var record = try ListingForRecord.fetchOne(db, key: ListingForRecord.key) ?? ListingForRecord()
            change(&record)
            try record.save(db)
            return record
        }
    }

    /// Forgets the choice and the clients: whoever signs in next has their own.
    func forgetListingFor() throws {
        _ = try writer.write { db in try ListingForRecord.deleteAll(db) }
    }

    /// Says whose a draft is, while that can still be said on this iPhone
    /// (``DraftRecord/canChangeOwner``): nothing of it is on the server, or the server refused it
    /// for its owner. A refused draft starts over as a new request. Returns whether it changed; a
    /// draft that is already an item in Listora is moved on its client's page instead.
    @discardableResult
    func setOwner(_ owner: ListingOwner, ofDraft draftID: String) throws -> Bool {
        try writer.write { db in
            guard var draft = try DraftRecord.fetchOne(db, key: draftID) else { throw DraftStoreError.notFound }
            guard draft.batchID == nil else { return false }
            return try Self.setOwner(owner, of: &draft, in: db)
        }
    }

    /// Says whose a whole bag is: the batch, for the items confirmed in it from now on, and every
    /// item of it already confirmed. Only while each of those can still change
    /// (``DraftRecord/canChangeOwner``), so a bag is never split between two owners here. Returns
    /// whether it changed.
    @discardableResult
    func setOwner(_ owner: ListingOwner, ofBatch batchID: String) throws -> Bool {
        try writer.write { db in
            guard var batch = try BatchRecord.fetchOne(db, key: batchID) else { throw DraftStoreError.notFound }
            var drafts = try DraftRecord.filter(DraftRecord.Columns.batchID == batchID).fetchAll(db)
            guard drafts.allSatisfy(\.canChangeOwner) else { return false }
            for index in drafts.indices {
                _ = try Self.setOwner(owner, of: &drafts[index], in: db)
            }
            batch.owner = owner
            try batch.update(db)
            return true
        }
    }

    private static func setOwner(_ owner: ListingOwner, of draft: inout DraftRecord, in db: Database) throws -> Bool {
        // A kept scan is the seller's own find, and its item is made by the scan.
        guard draft.canChangeOwner, draft.scanID == nil else { return false }
        if draft.ownerRefused {
            // The refused request made nothing: the next one is a new request.
            draft.createItemKey = UUID().uuidString.lowercased()
            draft.createItemSent = false
            draft.ownerRefused = false
            draft.retry = RetryState()
        }
        draft.owner = owner
        draft.ownerSynced = false
        draft.clientCode = nil
        try draft.update(db)
        return true
    }
}

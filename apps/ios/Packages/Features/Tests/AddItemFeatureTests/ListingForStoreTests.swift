import APIClient
import Core
import Foundation
import GRDB
import Testing
@testable import AddItemFeature

/// "Listing for" on the device (docs/features/batch.md): whose a draft and a batch are, kept
/// through a relaunch, and the device database's migration for it.
struct ListingForStoreTests {
    private let directory: TemporaryDirectory
    private let store: DraftStore
    private let jane = ListingOwner.client(.jane, pickup: .december)

    init() throws {
        directory = try TemporaryDirectory()
        store = try DraftStore(database: DraftDatabase(directory: directory.url))
    }

    private func reopened() throws -> DraftStore {
        try DraftStore(database: DraftDatabase(directory: directory.url))
    }

    private func photos() throws -> [(PreparedPhoto, PhotoRole)] {
        try [(TestImages.prepared(seed: 1), .front)]
    }

    @Test
    func `a draft keeps its client and pickup through reopening the database, as after a relaunch`() throws {
        let draft = try store.createDraft(photos: photos(), owner: jane)

        let saved = try #require(try reopened().draft(id: draft.id)).record
        #expect(saved.owner == jane)
        #expect(saved.owner?.client?.name == "Jane Roe")
        #expect(saved.owner?.pickup?.pickedUpOn == "2026-12-01")
        // No code yet: only the server gives one, so the draft says "Code on the way".
        #expect(saved.clientCode == nil)
        #expect(saved.isWaitingForCode)
        #expect(!saved.ownerSynced)
    }

    @Test
    func `the seller's own draft has no client and waits for no code`() throws {
        let draft = try store.createDraft(photos: photos())

        let saved = try #require(try reopened().draft(id: draft.id)).record
        #expect(saved.owner == .own)
        #expect(!saved.isWaitingForCode)
    }

    @Test
    func `every item confirmed in a bag is the bag's client's, through a relaunch`() throws {
        let (batch, drafts) = try store.confirmedBag(for: jane)
        #expect(drafts.map(\.owner) == [jane, jane, jane])

        let saved = try #require(try reopened().batch(id: batch.id))
        #expect(saved.record.owner == jane)
        #expect(saved.drafts.map(\.record.owner) == [jane, jane, jane])
        #expect(saved.drafts.map(\.record.batchPosition) == [0, 1, 2])
    }

    @Test
    func `photos shot later into a bag become items of the same client`() throws {
        let (batch, _) = try store.confirmedBag(for: jane, items: 1)
        // The seller switched to another client meanwhile: the bag stays the one it was started for.
        try store.addShots([ShotSignals(featurePrint: [7, 0, 0], tagLikelihood: 0)], to: batch.id, seed: 20)
        try store.groupUngroupedShots(in: batch.id)

        let more = try store.confirmStacks(in: batch.id)

        #expect(more.map(\.owner) == [jane])
        #expect(more.map(\.batchPosition) == [1])
    }

    @Test
    func `a kept scan is the seller's own find, whoever is being listed for`() throws {
        let draft = try store.createDraft(
            photos: photos(),
            owner: jane,
            scan: DraftScanOrigin(scanID: "scan-1", runID: "run-1", title: "Acme blue shirt"),
        )

        #expect(draft.owner == .own)
        #expect(try !store.setOwner(jane, ofDraft: draft.id))
    }

    @Test
    func `whose a draft is can change until its item is sent, and not after`() throws {
        let draft = try store.createDraft(photos: photos(), owner: jane)
        #expect(try store.setOwner(.client(.sam), ofDraft: draft.id))
        #expect(try store.draft(id: draft.id)?.record.owner == .client(.sam))

        // The create may have reached the server: its body is fixed.
        try store.updateDraft(draft.id) { $0.createItemSent = true }
        #expect(try !store.setOwner(.own, ofDraft: draft.id))
        #expect(try store.draft(id: draft.id)?.record.owner == .client(.sam))
    }

    @Test
    func `a draft the server refused for its owner starts over as a new request for the new owner`() throws {
        let draft = try store.createDraft(photos: photos(), owner: jane)
        try store.updateDraft(draft.id) { record in
            record.createItemSent = true
            record.ownerRefused = true
            record.retry.failure = OwnerRefusal.client.message
        }

        #expect(try store.setOwner(.client(.sam), ofDraft: draft.id))

        let saved = try #require(try store.draft(id: draft.id)).record
        #expect(saved.owner == .client(.sam))
        #expect(!saved.ownerRefused)
        #expect(!saved.createItemSent)
        #expect(saved.retry == RetryState())
        #expect(saved.createItemKey != draft.createItemKey)
    }

    @Test
    func `a bag changes hands as a whole, and not once an item of it may be in Listora`() throws {
        let (batch, drafts) = try store.confirmedBag(for: jane)

        #expect(try store.setOwner(.client(.sam, pickup: .january), ofBatch: batch.id))
        let moved = try #require(try store.batch(id: batch.id))
        #expect(moved.record.owner == .client(.sam, pickup: .january))
        #expect(moved.drafts.allSatisfy { $0.record.owner == .client(.sam, pickup: .january) })
        // One item of a bag is never moved on its own here.
        #expect(try !store.setOwner(jane, ofDraft: drafts[0].id))

        try store.updateDraft(drafts[1].id) { $0.createItemSent = true }
        #expect(try !store.setOwner(jane, ofBatch: batch.id))
        let kept = try #require(try store.batch(id: batch.id))
        #expect(kept.record.owner == .client(.sam, pickup: .january))
        #expect(kept.drafts.allSatisfy { $0.record.owner == .client(.sam, pickup: .january) })
        #expect(!kept.canChangeOwner)
    }

    @Test
    func `the choice and the clients it is made from are kept for the next launch, until forgotten`() throws {
        try store.updateListingFor { record in
            record.choice = .client(.jane, pickup: .december)
            record.clients = [.jane, .sam]
            record.pickups = [ListingClient.jane.id: [.january, .december]]
            record.clientsReadAt = Date(timeIntervalSince1970: 1_800_000_000)
        }

        let kept = try reopened().listingFor()
        #expect(kept.choice == .client(.jane, pickup: .december))
        #expect(kept.clients == [.jane, .sam])
        #expect(kept.pickups[ListingClient.jane.id] == [.january, .december])

        try store.forgetListingFor()
        #expect(try reopened().listingFor() == ListingForRecord())
    }

    @Test
    func `a database from before clients opens with its drafts and batches as they were`() throws {
        let old = try TemporaryDirectory()
        try FileManager.default.createDirectory(
            at: old.url.appending(path: "Photos", directoryHint: .isDirectory),
            withIntermediateDirectories: true,
        )
        let path = old.url.appending(path: "drafts.sqlite").path(percentEncoded: false)
        do {
            let queue = try DatabaseQueue(path: path)
            try DraftDatabase.migrator.migrate(queue, upTo: "v6: the thrift scan queue")
            let retry = #"{"attempt":0,"setbacks":0}"#
            try queue.write { db in
                try db.execute(
                    sql: """
                    INSERT INTO batch (id, createdAt, createBatchKey, nextPosition, interactionSynced, retry)
                    VALUES ('batch-1', ?, 'batch-key', 1, 0, ?)
                    """,
                    arguments: [Date(timeIntervalSince1970: 1_790_000_000), retry],
                )
                try db.execute(
                    sql: """
                    INSERT INTO draft (id, createdAt, createItemKey, createItemSent, serverItemID, sku, retry,
                                       batchID, batchPosition)
                    VALUES ('draft-1', ?, 'item-key', 1, 'item-1', 'AJ-000184', ?, 'batch-1', 0)
                    """,
                    arguments: [Date(timeIntervalSince1970: 1_790_000_000), retry],
                )
            }
        }

        let migrated = try DraftStore(database: DraftDatabase(directory: old.url))

        let draft = try #require(try migrated.draft(id: "draft-1")).record
        #expect(draft.serverItemID == "item-1")
        #expect(draft.sku == "AJ-000184")
        // An item from before clients has no owner here: it waits under "To sort" in Listora.
        #expect(draft.owner == nil)
        #expect(!draft.ownerSynced && !draft.ownerRefused)
        #expect(draft.clientCode == nil)
        #expect(try migrated.batch(id: "batch-1")?.record.owner == nil)
        #expect(try migrated.listingFor() == ListingForRecord())
        // The queue has nothing to do about the owner of such a draft.
        let work = try UploadPlanner.next(in: migrated.uploadSnapshot(), now: Date(), transferring: [], signedIn: true)
        #expect(work != .setOwner(draftID: "draft-1"))
    }
}

/// The upload queue's rule for an item the server made without its owner.
struct ListingForPlannerTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func draft(owner: ListingOwner?, itemID: String?, synced: Bool) -> DraftRecord {
        var draft = DraftRecord.new(now: now)
        draft.id = "d1"
        draft.owner = owner
        draft.serverItemID = itemID
        draft.ownerSynced = synced
        return draft
    }

    private func next(_ draft: DraftRecord) -> UploadWork? {
        UploadPlanner.next(
            in: UploadSnapshot(drafts: [draft], photos: [], deletions: []),
            now: now,
            transferring: [],
            signedIn: true,
        )
    }

    @Test
    func `an item the server made without its owner is moved to them`() {
        #expect(next(draft(owner: .own, itemID: "item-1", synced: false)) == .setOwner(draftID: "d1"))
        #expect(next(draft(owner: .client(.jane), itemID: "item-1", synced: false)) == .setOwner(draftID: "d1"))
    }

    @Test
    func `an item that is its owner's, or has none to be, is left alone`() {
        #expect(next(draft(owner: .own, itemID: "item-1", synced: true)) == nil)
        #expect(next(draft(owner: nil, itemID: "item-1", synced: false)) == nil)
    }

    @Test
    func `an item is created before it can be anyone's, and a refused one waits for the seller`() {
        #expect(next(draft(owner: .client(.jane), itemID: nil, synced: false)) == .createItem(draftID: "d1"))
        var refused = draft(owner: .client(.jane), itemID: nil, synced: false)
        refused.ownerRefused = true
        refused.retry.failure = OwnerRefusal.client.message
        #expect(next(refused) == nil)
    }

    @Test
    func `a client's item waiting to be tried again holds that client's later items back, so codes keep their order`() {
        var first = draft(owner: .client(.jane), itemID: nil, synced: false)
        first.retry.attempt = 1
        first.retry.retryAt = now.addingTimeInterval(30)
        var second = draft(owner: .client(.jane), itemID: nil, synced: false)
        second.id = "d2"
        var other = draft(owner: .client(.sam), itemID: nil, synced: false)
        other.id = "d3"
        func next(_ drafts: [DraftRecord], at time: Date) -> UploadWork? {
            UploadPlanner.next(
                in: UploadSnapshot(drafts: drafts, photos: [], deletions: []),
                now: time,
                transferring: [],
                signedIn: true,
            )
        }

        // Jane's second item waits for her first; Sam's does not.
        #expect(next([first, second], at: now) == nil)
        #expect(next([first, second, other], at: now) == .createItem(draftID: "d3"))
        #expect(next([first, second], at: now.addingTimeInterval(31)) == .createItem(draftID: "d1"))
        // The seller's own items take no code: nothing to keep in order.
        var own = first
        own.owner = .own
        #expect(next([own, second], at: now) == .createItem(draftID: "d2"))
        // An item that stopped for the seller holds nothing back.
        first.retry.retryAt = nil
        first.retry.failure = "Stopped."
        #expect(next([first, second], at: now) == .createItem(draftID: "d2"))
    }

    @Test
    func `the server's owner matches a draft's only with the same client and pickup`() {
        let jane = ListingOwner.client(.jane, pickup: .december)
        let server = ServerOwner(ownership: "client", clientID: ListingClient.jane.id, pickupID: "pickup-dec")
        #expect(server.matches(jane))
        #expect(!server.matches(.client(.jane)))
        #expect(!server.matches(.client(.sam, pickup: .december)))
        #expect(!server.matches(.own))
        #expect(ServerOwner(ownership: "own").matches(.own))
        #expect(!ServerOwner(ownership: "unsorted").matches(.own))
        #expect(!ServerOwner().matches(.own))
    }
}

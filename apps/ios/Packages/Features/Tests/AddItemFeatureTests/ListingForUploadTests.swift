import APIClient
import Foundation
import Testing
@testable import AddItemFeature

/// The upload queue's part in "Listing for" (docs/features/batch.md), against the fake server: an
/// item is created as its draft's owner's, a client's item keeps the code the server gave, a bag's
/// items get consecutive codes, and a code never skips or clashes because only the server gives it.
@MainActor
@Suite(.timeLimit(.minutes(1)))
struct ListingForUploadTests {
    /// The server's Jane Roe (JR) with one pickup, as the seller chose them.
    private func jane(_ server: FakeListoraServer) -> ListingOwner {
        let client = server.addClient(name: "Jane Roe", letters: "JR")
        let pickup = server.addPickup(clientID: client.id, on: "2026-12-01")
        return .client(ListingClient(client), pickup: ListingPickup(pickup))
    }

    private func photos(_ seed: UInt64 = 1) throws -> [(PreparedPhoto, PhotoRole)] {
        try [(TestImages.prepared(seed: seed), .front)]
    }

    private func ownerSent(_ request: StubRequest?) -> [String: Any]? {
        request.flatMap { FakeListoraServer.json($0.body) }?["owner"] as? [String: Any]
    }

    private func creates(_ server: FakeListoraServer) -> [StubRequest] {
        server.requests.filter { $0.method == "POST" && $0.path == "/v1/items" }
    }

    @Test
    func `a client's draft is created as theirs, in its pickup, and keeps the code the server gave`() async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        let draft = try harness.store.createDraft(photos: photos(), owner: owner)
        await harness.start()

        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        let saved = try #require(try harness.draft(draft.id)).record
        #expect(saved.clientCode == "JR001")
        #expect(saved.ownerSynced)
        #expect(!saved.isWaitingForCode)
        let item = try #require(harness.server.items.first)
        #expect(item.owner?.client?.id == owner.client?.id)
        #expect(item.owner?.pickup?.id == owner.pickup?.id)
        #expect(item.owner?.code == "JR001")
        // The owner went with the create; nothing had to be moved afterwards.
        let sent = try #require(ownerSent(creates(harness.server).first))
        #expect(sent["ownership"] as? String == "client")
        #expect(sent["clientId"] as? String == owner.client?.id)
        #expect(sent["pickupId"] as? String == owner.pickup?.id)
        #expect(harness.server.requests("POST", "/v1/item-owners").isEmpty)
        await harness.stop()
    }

    @Test
    func `the seller's own draft is created as their own, with no code`() async throws {
        let harness = try UploadHarness()
        _ = jane(harness.server)
        let draft = try harness.store.createDraft(photos: photos(), owner: .own)
        await harness.start()

        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        let saved = try #require(try harness.draft(draft.id)).record
        #expect(saved.clientCode == nil)
        #expect(saved.ownerSynced)
        #expect(harness.server.items.first?.ownership == "own")
        let sent = try #require(ownerSent(creates(harness.server).first))
        #expect(sent["ownership"] as? String == "own")
        #expect(sent["clientId"] == nil)
        await harness.stop()
    }

    @Test
    func `a draft from before clients is created without an owner, and left unsorted`() async throws {
        let harness = try UploadHarness()
        let draft = try harness.store.createDraft(photos: photos())
        try harness.store.updateDraft(draft.id) { $0.owner = nil }
        await harness.start()

        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        #expect(creates(harness.server).count == 1)
        #expect(ownerSent(creates(harness.server).first) == nil)
        #expect(harness.server.items.first?.ownership == "unsorted")
        #expect(harness.server.requests("POST", "/v1/item-owners").isEmpty)
        await harness.stop()
    }

    @Test
    func `a bag for one client gets consecutive codes in haul order`() async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        let (batch, drafts) = try harness.store.confirmedBag(for: owner)
        await harness.start()

        #expect(try await eventually {
            try drafts.allSatisfy { try harness.isFullyUploaded($0.id) }
        })
        let saved = try #require(try harness.store.batch(id: batch.id)).drafts
        #expect(saved.map(\.record.batchPosition) == [0, 1, 2])
        #expect(saved.map(\.record.clientCode) == ["JR001", "JR002", "JR003"])
        #expect(saved.map(\.record.ownerSynced) == [true, true, true])
        // The server's batch has the same codes at the same positions.
        let server = try #require(harness.server.batches.first)
        let codes = (0 ..< 3).map { position in
            harness.server.items.first { $0.id == server.positions[position] }?.owner?.code
        }
        #expect(codes == ["JR001", "JR002", "JR003"])
        #expect(harness.server.requests("POST", "/v1/item-owners").isEmpty)
        await harness.stop()
    }

    @Test
    func `with no connection a client's item waits for its code, through a relaunch, and no number is skipped`(
    ) async throws {
        let harness = try UploadHarness(signedIn: false)
        let owner = jane(harness.server)
        let first = try harness.store.createDraft(photos: photos(1), owner: owner)
        let second = try harness.store.createDraft(photos: photos(2), owner: owner)
        await harness.start()
        await harness.uploader.waitUntilIdle()

        // Saved on the device at once, with no code: "Code on the way".
        #expect(try harness.draft(first.id)?.record.isWaitingForCode == true)
        #expect(try harness.draft(second.id)?.record.isWaitingForCode == true)
        #expect(harness.server.requests.isEmpty)

        try await harness.relaunch()
        #expect(try harness.draft(first.id)?.record.owner == owner)
        #expect(try harness.draft(first.id)?.record.isWaitingForCode == true)

        // Back online: the server's first answers are lost on the way, then it gives the codes.
        harness.server.fail(
            { $0.method == "POST" && $0.path == "/v1/items" },
            times: 2,
            with: .error(503, code: "service_unavailable", retryable: true),
        )
        harness.tokens.signIn(UploadHarness.grant)
        await harness.uploader.wake()

        #expect(try await eventually {
            try harness.isFullyUploaded(first.id) && harness.isFullyUploaded(second.id)
        })
        // In the order the items were added, and nothing skipped by the tries that failed.
        #expect(try harness.draft(first.id)?.record.clientCode == "JR001")
        #expect(try harness.draft(second.id)?.record.clientCode == "JR002")
        #expect(harness.server.items.compactMap(\.owner?.code).sorted() == ["JR001", "JR002"])
        await harness.stop()
    }

    @Test
    func `a draft whose client is gone stops and asks who it is for, then is created for the one chosen`(
    ) async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        let sam = harness.server.addClient(name: "Sam Poe", letters: "SP", color: "teal")
        try harness.server.removeClient(#require(owner.client?.id))
        let draft = try harness.store.createDraft(photos: photos(), owner: owner)
        await harness.start()

        #expect(try await eventually { try harness.draft(draft.id)?.record.ownerRefused == true })
        let refused = try #require(try harness.draft(draft.id))
        #expect(refused.record.retry.failure == OwnerRefusal.client.message)
        #expect(refused.record.canChangeOwner)
        #expect(harness.server.items.isEmpty)
        let summary = DraftUploadSummary(draft: refused, transferring: [], isSignedIn: true)
        #expect(summary.needsOwner)
        #expect(!summary.canRetry)
        #expect(summary.text == "This client is no longer in Listora. Choose who this item is for.")

        #expect(try harness.store.setOwner(.client(ListingClient(sam)), ofDraft: draft.id))
        await harness.uploader.wake()

        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        let saved = try #require(try harness.draft(draft.id)).record
        #expect(saved.clientCode == "SP001")
        #expect(saved.ownerSynced)
        #expect(!saved.ownerRefused)
        // The refused request made nothing, and the new one is a request of its own.
        #expect(harness.server.items.count == 1)
        let keys = creates(harness.server).compactMap { $0.header("Idempotency-Key") }
        #expect(keys.first == draft.createItemKey)
        #expect(keys.last == saved.createItemKey)
        #expect(Set(keys).count == 2)
        await harness.stop()
    }

    @Test
    func `a bag whose pickup is gone is refused item by item, and goes on once the bag is chosen for again`(
    ) async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        try harness.server.removePickup(#require(owner.pickup?.id))
        let (batch, drafts) = try harness.store.confirmedBag(for: owner, items: 2)
        await harness.start()

        #expect(try await eventually {
            try drafts.allSatisfy { try harness.draft($0.id)?.record.ownerRefused == true }
        })
        #expect(try harness.draft(drafts[0].id)?.record.retry.failure == OwnerRefusal.pickup.message)
        #expect(harness.server.items.isEmpty)
        #expect(try harness.store.batch(id: batch.id)?.canChangeOwner == true)

        let again = try ListingOwner.client(#require(owner.client))
        #expect(try harness.store.setOwner(again, ofBatch: batch.id))
        await harness.uploader.wake()

        #expect(try await eventually {
            try drafts.allSatisfy { try harness.isFullyUploaded($0.id) }
        })
        let saved = try #require(try harness.store.batch(id: batch.id)).drafts
        #expect(saved.map(\.record.clientCode) == ["JR001", "JR002"])
        #expect(harness.server.items.allSatisfy { $0.owner?.pickup == nil })
        await harness.stop()
    }

    @Test
    func `a kept scan's item is made the seller's own right after the scan made it`() async throws {
        let harness = try UploadHarness()
        let draft = try harness.createScanDraft(scanID: "scan-1")
        #expect(draft.owner == .own)
        await harness.start()

        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        #expect(try await eventually { try harness.draft(draft.id)?.record.ownerSynced == true })
        #expect(harness.server.items.first?.ownership == "own")
        let moves = harness.server.requests("POST", "/v1/item-owners")
        #expect(moves.count == 1)
        let move = try #require(moves.first)
        let body = try #require(FakeListoraServer.json(move.body))
        let itemID = try #require(harness.server.item(ofScan: "scan-1"))
        #expect(body["itemIds"] as? [String] == [itemID])
        #expect((body["owner"] as? [String: Any])?["ownership"] as? String == "own")
        await harness.stop()
    }

    @Test
    func `a client's draft deleted before its item's answer arrived is found with the same owner and deleted`(
    ) async throws {
        let harness = try UploadHarness(policy: RetryPolicy(
            maxAttempts: 4,
            baseDelay: .seconds(30),
            maxDelay: .seconds(30),
            jitter: 1 ... 1,
        ))
        let owner = jane(harness.server)
        harness.server.fail({ $0.path == "/v1/items" }, with: .error(503, code: "service_unavailable", retryable: true))
        let draft = try harness.store.createDraft(photos: photos(), owner: owner)
        await harness.start()
        #expect(try await eventually { try harness.draft(draft.id)?.record.retry.attempt == 1 })

        try harness.store.deleteDraft(draft.id)
        await harness.uploader.wake()

        #expect(try await eventually { try harness.store.uploadSnapshot().deletions.isEmpty })
        #expect(harness.server.items.isEmpty)
        // The replay is the same request: the same key and the same owner, never another body.
        let sent = creates(harness.server)
        #expect(Set(sent.compactMap { $0.header("Idempotency-Key") }) == [draft.createItemKey])
        #expect(sent.allSatisfy { ownerSent($0)?["clientId"] as? String == owner.client?.id })
        await harness.stop()
    }

    @Test
    func `a deleted draft whose client is gone too leaves nothing to delete, and stops asking`() async throws {
        let harness = try UploadHarness(policy: RetryPolicy(
            maxAttempts: 4,
            baseDelay: .seconds(30),
            maxDelay: .seconds(30),
            jitter: 1 ... 1,
        ))
        let owner = jane(harness.server)
        harness.server.fail({ $0.path == "/v1/items" }, with: .error(503, code: "service_unavailable", retryable: true))
        let draft = try harness.store.createDraft(photos: photos(), owner: owner)
        await harness.start()
        #expect(try await eventually { try harness.draft(draft.id)?.record.retry.attempt == 1 })

        try harness.server.removeClient(#require(owner.client?.id))
        try harness.store.deleteDraft(draft.id)
        await harness.uploader.wake()

        #expect(try await eventually { try harness.store.uploadSnapshot().deletions.isEmpty })
        #expect(harness.server.items.isEmpty)
        #expect(creates(harness.server).count == 2)
        await harness.stop()
    }
}

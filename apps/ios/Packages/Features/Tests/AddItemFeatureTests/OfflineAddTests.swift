import APIClient
import Foundation
import Testing
@testable import AddItemFeature

/// Adding items with no connection (docs/features/offline.md), against the fake server with its
/// connection cut: what is added is saved here and sends itself once the server can be reached
/// again, however long that takes, in the order it was added, and nothing is sent twice. The
/// server alone gives out codes, so a client's item says "Code on the way" until then.
@MainActor
@Suite(.timeLimit(.minutes(1)))
struct OfflineAddTests {
    /// The server's Jane Roe (JR) with one pickup, as the seller chose them.
    private func jane(_ server: FakeListoraServer) -> ListingOwner {
        let client = server.addClient(name: "Jane Roe", letters: "JR")
        let pickup = server.addPickup(clientID: client.id, on: "2026-12-01")
        return .client(ListingClient(client), pickup: ListingPickup(pickup))
    }

    private func photos(_ seed: UInt64 = 1) throws -> [(PreparedPhoto, PhotoRole)] {
        try [(TestImages.prepared(seed: seed), .front)]
    }

    private func creates(_ server: FakeListoraServer) -> [StubRequest] {
        server.requests.filter { $0.method == "POST" && $0.path == "/v1/items" }
    }

    /// Lets the queue try for several times as long as it used to take to give up (four tries,
    /// 20 to 80 ms apart, in the tests' policy).
    private func stayOffline() async throws {
        try await Task.sleep(for: .milliseconds(900))
    }

    @Test
    func `items added with no connection wait, stop for nothing, and are created in order once it is back`(
    ) async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        harness.server.cutConnection()
        let drafts = try (1 ... 3).map { try harness.store.createDraft(photos: photos(UInt64($0)), owner: owner) }
        await harness.start()

        try await stayOffline()
        // Saved here, each waiting for its code, and none of them stopped for a Retry.
        for draft in drafts {
            let saved = try #require(try harness.draft(draft.id))
            #expect(saved.record.isWaitingForCode)
            #expect(saved.record.retry == RetryState())
            #expect(saved.photos.allSatisfy { $0.retry == RetryState() })
            let summary = DraftUploadSummary(
                draft: saved,
                transferring: [],
                isSignedIn: true,
                isOffline: harness.activity.isOffline,
            )
            #expect(summary.text == "Saved here. It uploads on its own once you're back online.")
            #expect(!summary.canRetry)
        }
        #expect(harness.activity.isOffline)
        #expect(harness.server.requests.isEmpty)

        // Back online, with nobody asking: the queue's own next try finds the server.
        harness.server.restoreConnection()
        #expect(try await eventually { try drafts.allSatisfy { try harness.isFullyUploaded($0.id) } })

        // Each item once, with its code, in the order it was added.
        #expect(try drafts.map { try harness.draft($0.id)?.record.clientCode } == ["JR001", "JR002", "JR003"])
        #expect(harness.server.items.count == 3)
        #expect(harness.server.items.map(\.owner?.code) == ["JR001", "JR002", "JR003"])
        #expect(creates(harness.server).count == 3)
        #expect(!harness.activity.isOffline)
        await harness.stop()
    }

    @Test
    func `the connection coming back sends what waited at once`() async throws {
        // A queue that would otherwise ask again only after a minute.
        var policy = RetryPolicy.test
        policy.maxOfflineDelay = .seconds(60)
        policy.baseDelay = .seconds(30)
        policy.maxDelay = .seconds(60)
        let harness = try UploadHarness(policy: policy)
        let owner = jane(harness.server)
        harness.server.cutConnection()
        let draft = try harness.store.createDraft(photos: photos(), owner: owner)
        await harness.start()
        #expect(try await eventually { harness.activity.isOffline })

        harness.server.restoreConnection()
        await harness.uploader.connectionMayBeBack()

        // Well before the queue's own next try, 24 seconds away at the least.
        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        #expect(try harness.draft(draft.id)?.record.clientCode == "JR001")
        await harness.stop()
    }

    @Test
    func `news of the connection starts the waits over from the shortest`() async throws {
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        let harness = try UploadHarness(now: { start })
        // Three tries in a row got no answer: the queue waits longer each time.
        for _ in 1 ... 3 {
            _ = await harness.uploader.serverUnreachable(.networkUnavailable)
        }
        let long = await harness.uploader.offline
        #expect(long.probes == 3)

        await harness.uploader.connectionMayBeBack()
        #expect(await harness.uploader.offline == PhotoUploader.OfflineWait())

        // A request sent before the news that fails after it waits the shortest, not the longest.
        _ = await harness.uploader.serverUnreachable(.networkUnavailable)
        let short = await harness.uploader.offline
        #expect(short.probes == 1)
        #expect(try #require(short.until) < #require(long.until))
    }

    @Test
    func `through a relaunch with no connection the drafts keep their order and their places`() async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        harness.server.cutConnection()
        let first = try harness.store.createDraft(photos: photos(1), owner: owner)
        await harness.start()
        try await stayOffline()

        try await harness.relaunch()
        let second = try harness.store.createDraft(photos: photos(2), owner: owner)
        await harness.uploader.wake()
        try await stayOffline()
        #expect(try harness.draft(first.id)?.record.retry == RetryState())

        harness.server.restoreConnection()
        #expect(try await eventually {
            try harness.isFullyUploaded(first.id) && harness.isFullyUploaded(second.id)
        })
        #expect(try harness.draft(first.id)?.record.clientCode == "JR001")
        #expect(try harness.draft(second.id)?.record.clientCode == "JR002")
        #expect(harness.server.items.count == 2)
        await harness.stop()
    }

    @Test
    func `an item whose answer was lost is the same item when sent again, days later too`() async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        // The request arrives and Listora makes the item, JR001; the answer never comes back,
        // and the connection is gone with it.
        harness.server.loseAnswer(to: { $0.method == "POST" && $0.path == "/v1/items" }, cuttingConnection: true)
        let draft = try harness.store.createDraft(photos: photos(), owner: owner)
        await harness.start()
        #expect(try await eventually { harness.server.items.count == 1 })
        try await stayOffline()
        #expect(try harness.draft(draft.id)?.record.isWaitingForCode == true)

        // More than a day passes with no connection: Listora has forgotten the request's key.
        harness.server.forgetIdempotencyKeys()
        harness.server.restoreConnection()

        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        // The item made the first time, with the code it took then; no second item, and no
        // second code used up: the client's next item is the next number.
        #expect(harness.server.items.count == 1)
        #expect(try harness.draft(draft.id)?.record.clientCode == "JR001")
        #expect(try harness.draft(draft.id)?.record.serverItemID == harness.server.items.first?.id)
        #expect(creates(harness.server).count == 2)
        let next = try harness.store.createDraft(photos: photos(2), owner: owner)
        await harness.uploader.wake()
        #expect(try await eventually { try harness.isFullyUploaded(next.id) })
        #expect(try harness.draft(next.id)?.record.clientCode == "JR002")
        await harness.stop()
    }

    @Test
    func `a client's later items wait behind one whose answer was lost, so codes stay in the order added`(
    ) async throws {
        let harness = try UploadHarness()
        let owner = jane(harness.server)
        harness.server.loseAnswer(to: { $0.method == "POST" && $0.path == "/v1/items" })
        let drafts = try (1 ... 3).map { try harness.store.createDraft(photos: photos(UInt64($0)), owner: owner) }
        await harness.start()

        #expect(try await eventually { try drafts.allSatisfy { try harness.isFullyUploaded($0.id) } })
        #expect(try drafts.map { try harness.draft($0.id)?.record.clientCode } == ["JR001", "JR002", "JR003"])
        #expect(harness.server.items.count == 3)
        await harness.stop()
    }

    @Test
    func `photos added with no connection are sent and attached once`() async throws {
        let harness = try UploadHarness()
        harness.server.cutConnection()
        let draft = try harness.createDraft(roles: [.front, .back, .tag])
        await harness.start()
        try await stayOffline()
        // The tag is read on the device meanwhile: that needs no connection.
        #expect(try await eventually { try harness.draft(draft.id)?.photos.last?.tagReadState == .done })

        harness.server.restoreConnection()
        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })

        let item = try #require(harness.server.items.first)
        #expect(item.photos.map(\.role) == ["front", "back", "tag"])
        #expect(harness.server.requests("POST", "/v1/upload-sessions").count == 3)
        #expect(harness.server.requests("POST", "/v1/items/\(item.id)/photos").count == 3)
        #expect(harness.server.requests("PUT", "/").count { $0.url.host() == harness.server.storageHost } == 3)
        await harness.stop()
    }

    @Test
    func `a connection that drops mid upload picks up where it stopped`() async throws {
        let harness = try UploadHarness()
        let draft = try harness.createDraft(roles: [.front, .back])
        // The first photo's bytes arrive; the connection is gone before the second's leave.
        harness.server.loseAnswer(to: { $0.method == "PUT" }, cuttingConnection: true)
        await harness.start()
        #expect(try await eventually { harness.server.requests("PUT", "/").count == 1 })
        try await stayOffline()
        #expect(try harness.draft(draft.id)?.photos.allSatisfy { $0.retry.failure == nil } == true)

        harness.server.restoreConnection()
        #expect(try await eventually { try harness.isFullyUploaded(draft.id) })
        #expect(harness.server.items.first?.photos.count == 2)
        await harness.stop()
    }

    @Test
    func `the server's own refusal still stops for the seller, as before`() async throws {
        let harness = try UploadHarness()
        harness.server.fail(
            { $0.method == "POST" && $0.path == "/v1/items" },
            times: 10,
            with: .error(503, code: "service_unavailable", message: "Listora is busy.", retryable: true),
        )
        let draft = try harness.createDraft(roles: [.front])
        await harness.start()

        #expect(try await eventually { try harness.draft(draft.id)?.record.retry.failure == "Listora is busy." })
        #expect(!harness.activity.isOffline)
        await harness.stop()
    }
}

/// What a draft and its photos say while the upload queue waits for a connection.
struct OfflineStatusTests {
    private func photo() throws -> DraftPhotoRecord {
        try DraftPhotoRecord.new(draftID: "d", position: 0, role: .front, photo: TestImages.prepared(), now: .now)
    }

    private func status(_ photo: DraftPhotoRecord, isSignedIn: Bool = true) -> PhotoUploadStatus {
        PhotoUploadStatus(photo: photo, isTransferring: false, isSignedIn: isSignedIn, isOffline: true)
    }

    @Test
    func `a photo waiting for the connection says so, and is not counted as failing`() throws {
        let waiting = try status(photo())

        #expect(waiting == .waitingForConnection)
        #expect(waiting.label == "Waiting for internet")
        #expect(!waiting.isFailed)
    }

    @Test
    func `what is already uploaded, or stopped, says that with no connection too`() throws {
        var done = try photo()
        done.step = .done
        done.serverPhotoID = "p"
        done.serverRole = done.role
        #expect(status(done) == .uploaded)

        var stopped = try photo()
        stopped.retry.failure = "Listora is busy."
        #expect(status(stopped) == .failed(message: "Listora is busy."))
    }

    @Test
    func `nobody signed in comes first: signing in is what the seller can do`() throws {
        #expect(try status(photo(), isSignedIn: false) == .waitingForSignIn)
    }
}

@MainActor
struct OfflinePlannerTests {
    @Test
    func `with no server in reach only what the device does on its own runs`() throws {
        let harness = try UploadHarness()
        let draft = try harness.createDraft(roles: [.front, .tag])
        let snapshot = try harness.store.uploadSnapshot()
        let tag = try #require(snapshot.photos.first { $0.role == .tag })

        let work = UploadPlanner.next(in: snapshot, now: .now, transferring: [], signedIn: true, reachable: false)
        #expect(work == .readTag(photoID: tag.id))

        try harness.store.updatePhoto(tag.id) { $0.tagReadState = .done }
        let idle = try UploadPlanner.next(
            in: harness.store.uploadSnapshot(),
            now: .now,
            transferring: [],
            signedIn: true,
            reachable: false,
        )
        #expect(idle == nil)
        #expect(try harness.draft(draft.id)?.record.serverItemID == nil)
    }

    @Test
    func `the wait for a connection grows to a minute and never past it`() {
        let policy = RetryPolicy.standard
        let waits = (1 ... 10).map { policy.offlineDelay(afterProbe: $0, random: 0.5) }

        #expect(waits.first == .seconds(2))
        #expect(waits.last == .seconds(60))
        #expect(waits == waits.sorted())
    }
}

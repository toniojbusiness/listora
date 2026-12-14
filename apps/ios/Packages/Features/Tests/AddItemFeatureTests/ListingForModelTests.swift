import APIClient
import Core
import Foundation
import Testing
@testable import AddItemFeature

/// The "Listing for" choice (docs/features/batch.md): made once, kept until the seller switches,
/// and still there with no internet.
@MainActor
@Suite(.timeLimit(.minutes(1)))
struct ListingForModelTests {
    private let directory: TemporaryDirectory
    private let source = FakeClientsSource(
        clients: [.jane, .sam],
        pickups: [ListingClient.jane.id: [.january, .december]],
    )

    init() throws {
        directory = try TemporaryDirectory()
    }

    /// The model as a new launch builds it, over the same database.
    private func launch() throws -> ListingForModel {
        try ListingForModel(store: DraftStore(database: DraftDatabase(directory: directory.url)), source: source)
    }

    @Test
    func `an account with no clients sees no choice, and its new items are the seller's own`() async throws {
        source.set { $0.clients = [] }
        let model = try launch()
        await model.refresh()

        #expect(!model.isShown)
        #expect(!model.needsChoice)
        #expect(model.owner == .own)
        #expect(model.problem == nil)
    }

    @Test
    func `with clients, adding waits for the choice, and a client's bag is never the seller's own by default`(
    ) async throws {
        let model = try launch()
        #expect(!model.isShown, "nothing is known before the first read")
        await model.refresh()

        #expect(model.isShown)
        #expect(model.needsChoice)
        #expect(model.clients == [.jane, .sam])

        model.choose(.client(.jane, pickup: .january))
        #expect(!model.needsChoice)
        #expect(model.owner == .client(.jane, pickup: .january))
    }

    @Test
    func `the choice stays for every item until the seller switches, through a relaunch`() async throws {
        let first = try launch()
        await first.refresh()
        first.choose(.client(.jane, pickup: .december))

        let second = try launch()
        #expect(second.owner == .client(.jane, pickup: .december))
        #expect(!second.needsChoice)

        second.choose(.own)
        #expect(try launch().choice == .own)
    }

    @Test
    func `with no internet the clients read before still show, and the choice can still be switched`() async throws {
        let online = try launch()
        await online.refresh()
        // As the choice's sheet does: the client's pickups are read when they are chosen.
        #expect(await online.loadPickups(of: .jane) == [.january, .december])
        online.choose(.client(.jane, pickup: .december))

        source.set { $0.failure = .networkUnavailable }
        let offline = try launch()
        await offline.refresh()

        #expect(offline.clients == [.jane, .sam])
        #expect(offline.pickups[ListingClient.jane.id] == [.january, .december])
        #expect(offline.owner == .client(.jane, pickup: .december))
        #expect(offline.problem?.contains("Can't reach Listora") == true)
        // A client's pickups read before are what the choice is made from; nothing says one is gone.
        #expect(await offline.readPickups(of: .jane) == nil)
        #expect(await offline.loadPickups(of: .jane) == [.january, .december])
        offline.choose(.client(.sam))
        #expect(try launch().owner == .client(.sam))
    }

    @Test
    func `a read brings the chosen client up to date and keeps the pickup chosen`() async throws {
        let model = try launch()
        await model.refresh()
        model.choose(.client(.jane, pickup: .december))
        var renamed = ListingClient.jane
        renamed.name = "Jane Doe-Roe"
        renamed.colorName = "cobalt"
        source.set { [renamed] in $0.clients = [renamed, .sam] }

        await model.refresh()

        #expect(model.choice == .client(renamed, pickup: .december))
        #expect(model.problem == nil)
    }

    @Test
    func `a chosen client who is gone is asked for again`() async throws {
        let model = try launch()
        await model.refresh()
        model.choose(.client(.jane, pickup: .december))
        source.set { $0.clients = [.sam] }

        await model.refresh()

        #expect(model.choice == nil)
        #expect(model.needsChoice)
        #expect(model.pickups[ListingClient.jane.id] == nil)
        #expect(try launch().choice == nil)
    }

    @Test
    func `a chosen pickup that is gone is dropped, and the newest one pointed out`() async throws {
        let model = try launch()
        await model.refresh()
        model.choose(.client(.jane, pickup: .december))
        source.set { $0.pickups[ListingClient.jane.id] = [.january] }

        await model.refresh()

        #expect(model.choice == .client(.jane))
        #expect(model.newerPickup == .january)
    }

    @Test
    func `a newer pickup of the chosen client is pointed out, an older one is not`() async throws {
        let model = try launch()
        await model.refresh()

        model.choose(.client(.jane, pickup: .december))
        await model.refresh()
        #expect(model.newerPickup == .january)

        model.choose(.client(.jane, pickup: .january))
        #expect(model.newerPickup == nil)

        model.choose(.client(.sam))
        #expect(model.newerPickup == nil, "Sam has no pickup yet")
        model.choose(.own)
        #expect(model.newerPickup == nil)
    }

    @Test
    func `a client's pickups are read when they are chosen, the newest first`() async throws {
        let model = try launch()
        await model.refresh()
        source.set { $0.pickups[ListingClient.sam.id] = [.january] }

        #expect(await model.loadPickups(of: .sam) == [.january])
        #expect(model.pickups[ListingClient.sam.id] == [.january])
        #expect(try launch().pickups[ListingClient.sam.id] == [.january])
    }

    @Test
    func `signing out forgets the choice and the clients`() async throws {
        let model = try launch()
        await model.refresh()
        model.choose(.client(.jane, pickup: .december))

        model.forget()

        #expect(model.choice == nil)
        #expect(model.clients.isEmpty)
        #expect(!model.isShown)
        let next = try launch()
        #expect(next.choice == nil)
        #expect(next.clients.isEmpty)
    }

    @Test
    func `a read while signed out says nothing and keeps what was read`() async throws {
        let model = try launch()
        await model.refresh()
        source.set {
            $0.failure = APIFailure(
                statusCode: 401,
                code: "unauthenticated",
                message: "Sign in again.",
                retryable: false,
            )
        }

        await model.refresh()

        #expect(model.problem == nil)
        #expect(model.clients == [.jane, .sam])
    }

    @Test
    func `a pickup reads as its day, with the year when it is another year`() throws {
        let now = try #require(ListingPickup(id: "now", pickedUpOn: "2026-12-13").day)
        #expect(ListingPickup.december.title(now: now) == "Picked up Dec 1")
        #expect(ListingPickup.january.title(now: now) == "Picked up Jan 5, 2027")
        #expect(ListingPickup(id: "odd", pickedUpOn: "soon").title(now: now) == "Picked up soon")
        #expect(ListingOwner.client(.jane, pickup: .december).detail(now: now) == "Jane Roe · JR · Picked up Dec 1")
        #expect(ListingOwner.client(.sam).detail(now: now) == "Sam Poe · SP · No pickup")
        #expect(ListingOwner.client(.sam).title == "Client 2")
        #expect(ListingOwner.own.title == "My own")
        #expect(
            ListingForBar.hint(for: .january, of: .client(.jane, pickup: .december), now: now)
                == "Client 1 has a newer pickup: picked up Jan 5, 2027. Tap to switch.",
        )
        #expect(
            ListingForBar.hint(for: .january, of: .client(.jane), now: now)
                == "Client 1 has a pickup these could go in: picked up Jan 5, 2027. Tap to choose it.",
        )
    }
}

/// New drafts and batches take the "Listing for" choice.
@MainActor
@Suite(.timeLimit(.minutes(1)))
struct ListingForAddItemTests {
    private func makeModel(_ harness: UploadHarness, source: FakeClientsSource) -> AddItemModel {
        AddItemModel(
            store: harness.store,
            uploader: harness.uploader,
            activity: harness.activity,
            meter: InteractionMeter(storage: InMemoryInteractionStorage()),
            listingFor: ListingForModel(store: harness.store, source: source),
        )
    }

    @Test
    func `a new draft and a new batch are whose the seller is listing for, until they switch`() async throws {
        // Signed out, so nothing uploads: this is about what is kept on the device.
        let harness = try UploadHarness(signedIn: false)
        let source = FakeClientsSource(clients: [.jane, .sam], pickups: [ListingClient.jane.id: [.december]])
        let model = makeModel(harness, source: source)
        await model.listingFor?.refresh()
        #expect(model.needsListingFor)

        model.listingFor?.choose(.client(.jane, pickup: .december))
        #expect(!model.needsListingFor)
        let first = try #require(await model.save([(TestImages.prepared(seed: 1), .front)]))
        let second = try #require(await model.save([(TestImages.prepared(seed: 2), .front)]))
        let batchID = try #require(model.beginBatch())

        let jane = ListingOwner.client(.jane, pickup: .december)
        #expect(try harness.draft(first)?.record.owner == jane)
        #expect(try harness.draft(second)?.record.owner == jane)
        #expect(try harness.store.batch(id: batchID)?.record.owner == jane)

        model.listingFor?.choose(.own)
        let third = try #require(await model.save([(TestImages.prepared(seed: 3), .front)]))
        #expect(try harness.draft(third)?.record.owner == .own)
        // The drafts made before keep whose they were.
        #expect(try harness.draft(first)?.record.owner == jane)
        await harness.stop()
    }

    @Test
    func `photos added to a draft do not change whose it is`() async throws {
        let harness = try UploadHarness(signedIn: false)
        let source = FakeClientsSource(clients: [.jane])
        let model = makeModel(harness, source: source)
        await model.listingFor?.refresh()
        model.listingFor?.choose(.client(.jane))
        let draft = try #require(await model.save([(TestImages.prepared(seed: 1), .front)]))

        model.listingFor?.choose(.own)
        _ = try await model.save([(TestImages.prepared(seed: 2), .back)], to: draft)

        let saved = try #require(try harness.draft(draft))
        #expect(saved.photos.count == 2)
        #expect(saved.record.owner == .client(.jane))
        await harness.stop()
    }

    @Test
    func `a model built without the choice lists everything as the seller's own`() async throws {
        let harness = try UploadHarness(signedIn: false)
        let model = AddItemModel(
            store: harness.store,
            uploader: harness.uploader,
            activity: harness.activity,
            meter: InteractionMeter(storage: InMemoryInteractionStorage()),
        )
        #expect(!model.needsListingFor)
        #expect(!model.showsOwnTag)
        let draft = try #require(await model.save([(TestImages.prepared(seed: 1), .front)]))
        #expect(try harness.draft(draft)?.record.owner == .own)
        await harness.stop()
    }
}

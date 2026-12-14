import APIClient
import Core
import Foundation
import Testing
@testable import AddItemFeature

// Invented clients and pickups; no real person's details.

/// "New pickup" where the seller picks who a bag is for, and whose bag the camera says it is
/// shooting (docs/features/batch.md, "Listing for").
@MainActor
@Suite(.timeLimit(.minutes(1)))
struct ListingForPickupTests {
    private let directory: TemporaryDirectory
    private let source = FakeClientsSource(
        clients: [.jane, .sam],
        pickups: [ListingClient.jane.id: [.december]],
    )
    /// The seller's clock: noon on 14 December 2026, in this machine's calendar.
    private static let noon = Calendar.current.date(
        from: DateComponents(year: 2026, month: 12, day: 14, hour: 12),
    ) ?? Date()

    init() throws {
        directory = try TemporaryDirectory()
    }

    /// The model as a new launch builds it, over the same database, on `day`.
    private func launch(on day: Date = ListingForPickupTests.noon) throws -> ListingForModel {
        try ListingForModel(
            store: DraftStore(database: DraftDatabase(directory: directory.url), now: { day }),
            source: source,
        )
    }

    /// The model with the clients read and Jane's pickups too, as the choice reads them when she
    /// is picked.
    private func opened() async throws -> ListingForModel {
        let model = try launch()
        await model.refresh()
        _ = await model.loadPickups(of: .jane)
        return model
    }

    @Test
    func `a new pickup is recorded for the client on today's date, and kept as their newest`() async throws {
        let model = try await opened()
        #expect(model.offersNewPickup(for: .jane))

        let pickup = try #require(await model.startPickup(of: .jane))

        #expect(pickup.pickedUpOn == "2026-12-14")
        #expect(source.pickupStarts.map(\.clientID) == [ListingClient.jane.id])
        #expect(source.pickupStarts.map(\.day) == ["2026-12-14"])
        #expect(model.pickups[ListingClient.jane.id] == [pickup, .december])
        #expect(model.pickupProblem == nil)
        #expect(model.startingPickupOf == nil)
        // Kept on the device: the next launch offers it with no internet.
        source.set { $0.failure = .networkUnavailable }
        #expect(try launch().pickups[ListingClient.jane.id] == [pickup, .december])
    }

    @Test
    func `a client with a pickup today is not offered another, and asking answers the one they have`() async throws {
        let model = try await opened()
        let first = try #require(await model.startPickup(of: .jane))

        #expect(!model.offersNewPickup(for: .jane))
        #expect(model.offersNewPickup(for: .sam), "another client's bag is its own pickup")
        #expect(await model.startPickup(of: .jane) == first)
        #expect(source.pickupStarts.count == 1)
        // The next day is a new bag.
        let tomorrow = try launch(on: Self.noon.addingTimeInterval(24 * 60 * 60))
        #expect(tomorrow.offersNewPickup(for: .jane))
    }

    @Test
    func `with no internet the pickup is not started, and trying again never makes two`() async throws {
        let model = try await opened()
        source.set { $0.failure = .networkUnavailable }

        #expect(await model.startPickup(of: .jane) == nil)
        #expect(model.pickupProblem?.contains("Couldn't start the pickup") == true)
        #expect(model.pickups[ListingClient.jane.id] == [.december])

        source.set { $0.failure = nil }
        let pickup = try #require(await model.startPickup(of: .jane))

        #expect(model.pickupProblem == nil)
        #expect(model.pickups[ListingClient.jane.id] == [pickup, .december])
        // The same request both times: a lost answer to the first would be this pickup.
        #expect(Set(source.pickupStarts.map(\.key)).count == 1)
        #expect(source.pickupStarts.count == 2)
    }

    @Test
    func `a client who is gone gets no pickup, and is no longer offered`() async throws {
        let model = try launch()
        await model.refresh()
        model.choose(.client(.jane, pickup: .december))
        source.set { $0.clients = [.sam] }

        #expect(await model.startPickup(of: .jane) == nil)

        #expect(model.pickupProblem == "Client 1 is no longer in Listora.")
        #expect(model.clients == [.sam])
        #expect(model.choice == nil)
        model.dismissPickupProblem()
        #expect(model.pickupProblem == nil)
    }

    @Test
    func `a pickup's day is the seller's calendar day`() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles") ?? .current
        // 07:30 UTC on the 15th is still the evening of the 14th in Los Angeles.
        let evening = Date(timeIntervalSince1970: 1_797_319_800)

        #expect(ListingPickup.dayString(evening, calendar: calendar) == "2026-12-14")
        var utc = calendar
        utc.timeZone = TimeZone(identifier: "UTC") ?? .current
        #expect(ListingPickup.dayString(evening, calendar: utc) == "2026-12-15")
    }

    @Test
    func `the pickup is recorded through Listora's pickups, once for one request`() async throws {
        let harness = try UploadHarness()
        let client = harness.server.addClient(name: "Jane Roe", letters: "JR")
        let api = UploadAPI(client: APIClient(
            baseURL: harness.server.baseURL,
            accessTokens: harness.tokens,
            session: URLSession(configuration: StubURLProtocol.configuration()),
        ).client)

        let day = "2026-12-14"
        let pickup = try #require(try await api.startPickup(clientID: client.id, day: day, idempotencyKey: "k1"))
        let again = try await api.startPickup(clientID: client.id, day: day, idempotencyKey: "k1")

        #expect(pickup.pickedUpOn == "2026-12-14")
        #expect(again == pickup)
        #expect(try await api.pickups(clientID: client.id) == [pickup])
        #expect(try await api.startPickup(clientID: "gone", day: day, idempotencyKey: "k2") == nil)
        await harness.stop()
    }
}

/// Whose bag the camera and the batch screens say is being shot.
@MainActor
@Suite(.timeLimit(.minutes(1)))
struct ShootingOwnerTests {
    private func makeModel(_ harness: UploadHarness, source: FakeClientsSource?) -> AddItemModel {
        AddItemModel(
            store: harness.store,
            uploader: harness.uploader,
            activity: harness.activity,
            meter: InteractionMeter(storage: InMemoryInteractionStorage()),
            listingFor: source.map { ListingForModel(store: harness.store, source: $0) },
        )
    }

    @Test
    func `the camera names the client by number and name, on their color`() {
        let owner = ListingOwner.client(.jane, pickup: .december)

        #expect(owner.shootingTitle == "Client 1 · Jane Roe")
        #expect(owner.shootingLabel == "Listing for Client 1, Jane Roe")
        #expect(owner.shootingDetail(now: Date(timeIntervalSince1970: 1_797_319_800)).hasPrefix("JR · Picked up Dec 1"))
        #expect(ListingOwner.client(.jane).shootingDetail() == "JR · No pickup")
        #expect(ListingClient.jane.color == .magenta)
        #expect(ListingOwner.own.shootingTitle == "My own")
        #expect(ListingOwner.own.shootingLabel == "Listing for My own")
    }

    @Test
    func `a bag keeps saying whose it was started for, whatever the choice is now`() async throws {
        let harness = try UploadHarness(signedIn: false)
        let source = FakeClientsSource(clients: [.jane, .sam], pickups: [ListingClient.jane.id: [.december]])
        let model = makeModel(harness, source: source)
        await model.listingFor?.refresh()
        model.listingFor?.choose(.client(.jane, pickup: .december))
        let bag = try #require(model.beginBatch())

        #expect(model.shootingOwner() == .client(.jane, pickup: .december))
        #expect(model.shootingOwner(ofBatch: bag) == .client(.jane, pickup: .december))

        // The seller switches, then keeps shooting the first bag: it is still Jane's.
        model.listingFor?.choose(.own)
        #expect(model.shootingOwner() == .own, "with clients, the seller's own says so too")
        #expect(model.shootingOwner(ofBatch: bag) == .client(.jane, pickup: .december))
        await harness.stop()
    }

    @Test
    func `an account with no clients sees no owner on the camera`() async throws {
        let harness = try UploadHarness(signedIn: false)
        let model = makeModel(harness, source: FakeClientsSource())
        await model.listingFor?.refresh()
        let bag = try #require(model.beginBatch())

        #expect(model.shootingOwner() == nil)
        #expect(model.shootingOwner(ofBatch: bag) == nil)
        #expect(makeModel(harness, source: nil).shootingOwner() == nil)
        await harness.stop()
    }
}

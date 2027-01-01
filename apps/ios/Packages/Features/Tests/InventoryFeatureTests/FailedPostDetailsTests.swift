import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// The details of a listing that did not go through (docs/features/failed-posts.md): the shop's
/// form, Try again, the listing's own review as its editor, and that nothing of hers changes
/// unless she changes it.
@MainActor
@Suite("Failed listing details")
struct FailedPostDetailsTests {
    // MARK: The details

    @Test
    func `shows the fields as the server orders them, and which screen changes each`() async {
        let service = FakeInventoryService()
        service.failedPostList = [Fixtures.failedPost(1)]
        let model = FailedPostDetailsModel(listingID: Fixtures.failedPost(1).listingId, service: service)
        #expect(model.phase == .loading)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.fields.map(\.label) == ["Brand", "Photos", "Description", "Price"])
        #expect(model.fields.first?.state.value1 == .refused)
        #expect(model.fields.map { model.editor(of: $0) } == [.item, .item, .listing, .listing])
        #expect(model.tryAgain == .retry)
        // Reading it asked for the list and nothing else.
        #expect(service.calls == ["failedPosts:\(Fixtures.failedPost(1).listingId)"])
    }

    @Test
    func `offers no way to change a field that cannot be changed now, or that this app does not know`() async {
        let fields = [
            Fixtures.failedField(.brand, "Brand", value: "Levis", state: .unknown),
            Schemas.FailedPostField(
                key: .init(value2: "shipping"),
                label: "Shipping",
                value: "Free",
                state: .init(value2: "held"),
                editor: .init(value2: "shop"),
            ),
        ]
        let post = Fixtures.failedPost(1, tryAgain: nil, canChange: false, fields: fields)
        let model = FailedPostDetailsModel(listingID: post.listingId, post: post, service: FakeInventoryService())
        #expect(model.phase == .loaded)
        #expect(model.fields.map { model.editor(of: $0) } == [nil, nil])
        #expect(model.tryAgain == nil)
        #expect(await model.tryAgainNow() == false)
    }

    @Test
    func `tries again through the listing's own retry, or its own List or Relist`() async {
        for (way, expected) in [
            (Schemas.KnownFailedPostTryAgain.retry, "retry:\(Fixtures.failedPost(1).id)"),
            (.publish, "perform"),
            (.relist, "perform"),
        ] {
            let service = FakeInventoryService()
            let post = Fixtures.failedPost(1, tryAgain: way)
            let model = FailedPostDetailsModel(listingID: post.listingId, post: post, service: service)
            #expect(await model.tryAgainNow())
            #expect(service.calls == [expected])
            switch way {
            case .retry: #expect(service.requests.isEmpty)
            case .publish: #expect(service.requests.map(\.0) == [.publish(listingID: post.listingId)])
            case .relist: #expect(service.requests.map(\.0) == [.relist(listingID: post.listingId)])
            }
        }
    }

    @Test
    func `says why the shop will not take it as it is, and sends the same try again after a lost answer`() async {
        let service = FakeInventoryService()
        let post = Fixtures.failedPost(1, tryAgain: .publish)
        let model = FailedPostDetailsModel(listingID: post.listingId, post: post, service: service)
        service.failure = APIFailure(
            statusCode: 422,
            code: "validation_failed",
            message: "Depop needs one of its sizes for this category: 24, 25.",
            retryable: false,
        )
        #expect(await model.tryAgainNow() == false)
        #expect(model.problem == "Depop needs one of its sizes for this category: 24, 25.")

        // An answer that never arrived: the next tap sends the same try, so it is never queued twice.
        service.failure = .networkUnavailable
        #expect(await model.tryAgainNow() == false)
        #expect(await model.tryAgainNow())
        #expect(model.problem == nil)
        let keys = service.requests.map(\.1)
        #expect(keys.count == 3)
        #expect(keys[0] != keys[1])
        #expect(keys[1] == keys[2])
    }

    @Test
    func `shows what she changed after an edit, and says so once it is no longer a failed listing`() async {
        let service = FakeInventoryService()
        let post = Fixtures.failedPost(1)
        service.failedPostList = [post]
        let model = FailedPostDetailsModel(listingID: post.listingId, post: post, service: service)
        // She saved a brand on the item's own screen; the details are read again.
        service.failedPostList = [Fixtures.failedPost(1, fields: [
            Fixtures.failedField(.brand, "Brand", value: "Levi's", state: .changed, editor: .item),
        ])]
        await model.load()
        #expect(model.fields.map(\.value) == ["Levi's"])
        #expect(model.fields.first?.state.value1 == .changed)

        // A read that fails keeps what is on screen.
        service.failure = .networkUnavailable
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.fields.map(\.value) == ["Levi's"])

        // Tried again from the item's screen meanwhile.
        service.failedPostList = []
        await model.load()
        #expect(model.phase == .gone)
    }

    @Test
    func `changes nothing when the details are only opened and closed`() async {
        let service = FakeInventoryService()
        service.failedPostList = [Fixtures.failedPost(1)]
        let model = FailedPostDetailsModel(listingID: Fixtures.failedPost(1).listingId, service: service)
        await model.load()
        _ = model.fields
        _ = model.tryAgain
        // "Not now": every call made was the read. Nothing was saved, sent, or tried.
        #expect(service.calls.allSatisfy { $0.hasPrefix("failedPosts:") })
        #expect(service.requests.isEmpty)
        #expect(service.variantsSent.isEmpty)
        #expect(service.replaced.isEmpty)
    }

    // MARK: Correcting the listing's own text

    @Test
    func `opens the listing's own review straight away, and saves a correction without sending it`() async {
        let service = FakeInventoryService()
        let draft = Fixtures.listing(
            status: .draft,
            label: "Couldn't list it. Tap Retry.",
            tone: .failed,
            actions: [],
            latest: Fixtures.operation(kind: .create, status: .failed, label: "Couldn't list it", tone: .failed),
            variant: .init(title: "Straight leg jeans", description: "Medium wash.", price: Fixtures.usd(2400)),
        )
        let store = ListingCopyStore(directory: URL.temporaryDirectory.appending(path: UUID().uuidString))
        let model = ListingFlowModel(
            item: Fixtures.item(listings: [draft]),
            service: service,
            listingCopy: store,
            correcting: "ebay",
        )
        // No chooser: the one listing's review, with its own words.
        #expect(model.step == .review)
        await model.prepare()
        #expect(model.step == .review)
        #expect(model.current?.id == "ebay")
        #expect(model.queue.count == 1)
        #expect(model.title == "Straight leg jeans")
        #expect(model.description == "Medium wash.")
        #expect(model.priceCents == 2400)
        #expect(model.sendTitle == "Save")

        model.description = "Medium wash, no marks."
        #expect(await model.publish())
        // Saved over the draft, and nothing sent: Try again is the details' own button.
        #expect(service.calls.contains("replace"))
        #expect(!service.calls.contains("perform"))
        #expect(!service.calls.contains("create"))
        #expect(service.requests.isEmpty)
        #expect(service.variantsSent.last?.description == "Medium wash, no marks.")
    }

    // MARK: The item's screen

    @Test
    func `offers Check details on a listing that did not go through, after its Retry or its List`() {
        let failedCreate = Fixtures.operation(kind: .create, status: .failed, label: "Couldn't list it", tone: .failed)
        let row = MarketplaceRowState(
            marketplace: .ebay,
            listing: Fixtures.listing(
                status: .draft,
                label: "Couldn't list it. Tap Retry.",
                tone: .failed,
                actions: [],
                latest: failedCreate,
            ),
            connection: Fixtures.connection(.ebay, mode: "api"),
        )
        #expect(row.actions == [.retry(operationID: Fixtures.operationID), .checkDetails])
        #expect(MarketplaceRowState.Action.checkDetails.title == "Check details")

        // One Listora's own check refused has no Retry: List, and its details.
        let refused = Fixtures.operation(
            kind: .create,
            status: .failed,
            label: "Couldn't list it",
            tone: .failed,
            retryable: false,
        )
        let listed = MarketplaceRowState(
            marketplace: .ebay,
            listing: Fixtures.listing(
                status: .draft,
                label: "Couldn't list it",
                tone: .failed,
                actions: [.publish],
                latest: refused,
            ),
            connection: Fixtures.connection(.ebay, mode: "api"),
        )
        #expect(listed.actions == [.list, .checkDetails])

        // A failed end is not a listing that did not go through.
        let failedEnd = Fixtures.operation(kind: .end, status: .failed, label: "Couldn't end it", tone: .failed)
        let ended = MarketplaceRowState(
            marketplace: .ebay,
            listing: Fixtures.listing(label: "Couldn't end the listing. Tap Retry.", tone: .failed, latest: failedEnd),
            connection: Fixtures.connection(.ebay, mode: "api"),
        )
        #expect(!ended.actions.contains(.checkDetails))
    }
}

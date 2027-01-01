import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// A listing that did not go through (docs/features/failed-posts.md): what opens by itself, its
/// details, and that nothing of hers changes unless she changes it.
@MainActor
@Suite("Failed listings")
struct FailedPostsTests {
    /// Another sheet over the app, up until it is closed.
    @MainActor
    private final class OtherSheet {
        var isUp = true
    }

    private func following(_ service: FakeInventoryService) -> FailedPostsModel {
        FailedPostsModel(service: service, isSignedIn: { true })
    }

    // MARK: What opens by itself

    @Test
    func `opens nothing for what had already failed when the app was opened`() async {
        let service = FakeInventoryService()
        service.failedPostList = [Fixtures.failedPost(1), Fixtures.failedPost(2)]
        let model = following(service)
        await model.check()
        await model.check()
        #expect(model.presentation == nil)
    }

    @Test
    func `opens the details of one listing that fails while the app is open, once`() async {
        let service = FakeInventoryService()
        let model = following(service)
        await model.check()
        service.failedPostList = [Fixtures.failedPost(1)]
        await model.check()
        #expect(model.presentation?.posts.map(\.listingId) == [Fixtures.failedPost(1).listingId])

        // "Not now": it is closed, and the same failure never opens again.
        model.presentation = nil
        await model.check()
        #expect(model.presentation == nil)
        // The same listing failing again, after another try, is news.
        service.failedPostList = [Fixtures.failedPost(1, failedAt: Fixtures.date.addingTimeInterval(60))]
        await model.check()
        #expect(model.presentation?.posts.count == 1)
    }

    @Test
    func `opens one short list for several that fail at once, in the order they failed`() async {
        let service = FakeInventoryService()
        let model = following(service)
        await model.check()
        // The server lists the newest first.
        service.failedPostList = [Fixtures.failedPost(2), Fixtures.failedPost(1)]
        await model.check()
        let posts = model.presentation?.posts ?? []
        #expect(posts.map(\.item.sku) == ["CL-1", "CL-2"])
        #expect(FailedPostsSheet.title(for: posts) == "2 could not be listed on Depop")
        #expect(FailedPostsSheet.title(for: posts + [Fixtures.failedPost(3, on: .poshmark)])
            == "3 could not be listed")
    }

    @Test
    func `waits while another sheet is up, and never stacks a second one over the first`() async {
        let service = FakeInventoryService()
        let model = following(service)
        let other = OtherSheet()
        model.canPresent = { !other.isUp }
        await model.check()
        service.failedPostList = [Fixtures.failedPost(1)]
        await model.check()
        #expect(model.presentation == nil)

        // Another fails meanwhile; once the other sheet is closed, both open as one list.
        service.failedPostList = [Fixtures.failedPost(2), Fixtures.failedPost(1)]
        other.isUp = false
        await model.check()
        #expect(model.presentation?.posts.map(\.item.sku) == ["CL-1", "CL-2"])

        // While that list is open, a third waits for it to close.
        let open = model.presentation?.id
        service.failedPostList = [Fixtures.failedPost(3)] + service.failedPostList
        await model.check()
        #expect(model.presentation?.id == open)
        model.presentation = nil
        await model.check()
        #expect(model.presentation?.posts.map(\.item.sku) == ["CL-3"])
    }

    @Test
    func `drops a waiting failure that was tried again meanwhile, and keeps what it knows when a read fails`() async {
        let service = FakeInventoryService()
        let model = following(service)
        let other = OtherSheet()
        model.canPresent = { !other.isUp }
        await model.check()
        service.failedPostList = [Fixtures.failedPost(1)]
        await model.check()
        // She tapped Retry on the item's screen: it is no longer a failed listing.
        service.failedPostList = []
        other.isUp = false
        await model.check()
        #expect(model.presentation == nil)

        service.failedPostList = [Fixtures.failedPost(2)]
        service.failure = .networkUnavailable
        await model.check()
        #expect(model.presentation == nil)
        await model.check()
        #expect(model.presentation?.posts.map(\.item.sku) == ["CL-2"])
    }

    @Test
    func `starts over for the next person`() async {
        let service = FakeInventoryService()
        let model = following(service)
        await model.check()
        service.failedPostList = [Fixtures.failedPost(1)]
        await model.check()
        model.signedOut()
        #expect(model.presentation == nil)
        // The next sign-in's first read is what had already failed: nothing opens.
        await model.check()
        #expect(model.presentation == nil)
    }
}

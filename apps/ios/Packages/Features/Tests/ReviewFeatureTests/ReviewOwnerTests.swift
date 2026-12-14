import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import ReviewFeature

// An invented client; no real person's details.

/// Whose the item under review is, and its code (docs/features/review.md).
@MainActor
struct ReviewOwnerTests {
    /// The fixture item as a client's, with its code.
    private func clientItem(
        code: String? = "JR003",
        color: String = "cobalt",
        status: Schemas.KnownItemStatus = .draft,
    ) -> Schemas.Item {
        var item = Fixtures.item(status: status)
        item.ownership = .init(value1: .client, value2: "client")
        item.client = .init(
            id: "client-jr",
            number: 1,
            name: "Jane Roe",
            codeLetters: "JR",
            color: .init(value1: Schemas.KnownClientColor(rawValue: color), value2: color),
        )
        item.clientCode = code
        return item
    }

    @Test
    func `a client's item shows whose it is and its code, in the client's color`() throws {
        let owner = try #require(ReviewOwner(clientItem()))

        #expect(owner.client.label == "Client 1")
        #expect(owner.client.heading == "Client 1 - Jane Roe - JR")
        #expect(owner.code == "JR003")
        #expect(owner.client.colorName == "cobalt")
    }

    @Test
    func `a client's item still waiting for its code shows the client alone`() throws {
        let owner = try #require(ReviewOwner(clientItem(code: nil)))

        #expect(owner.code == nil)
        #expect(owner.client.codeLetters == "JR")
    }

    @Test
    func `a color added after this build is kept by name, for the design system to stand in for`() throws {
        let owner = try #require(ReviewOwner(clientItem(color: "periwinkle")))

        #expect(owner.client.colorName == "periwinkle")
    }

    @Test
    func `the seller's own item, and one not sorted yet, show no owner and no code`() {
        var own = Fixtures.item()
        own.ownership = .init(value1: .own, value2: "own")
        var unsorted = Fixtures.item()
        unsorted.ownership = .init(value1: .unsorted, value2: "unsorted")
        var noClient = Fixtures.item()
        noClient.ownership = .init(value1: .client, value2: "client")

        #expect(ReviewOwner(own) == nil)
        #expect(ReviewOwner(unsorted) == nil)
        #expect(ReviewOwner(Fixtures.item()) == nil, "an answer from before clients says nothing of the owner")
        #expect(ReviewOwner(noClient) == nil)
    }

    @Test
    func `the review and the saved screen of a client's item carry the client and the code`() async throws {
        let harness = ReviewFlowHarness()
        await harness.service.setItems([.success(clientItem(status: .ready))])
        let model = harness.model()

        await model.start()

        #expect(model.owner?.client.label == "Client 1")
        #expect(model.owner?.code == "JR003")
        let saved = try #require(model.saved)
        #expect(saved.clientCode == "JR003")
        #expect(saved.owner?.client.number == 1)
    }

    @Test
    func `the saved screen of the seller's own item names no client`() async throws {
        let harness = ReviewFlowHarness()
        await harness.service.setItems([.success(Fixtures.item(status: .ready))])
        let model = harness.model()

        await model.start()

        #expect(model.owner == nil)
        #expect(try #require(model.saved).owner == nil)
    }
}

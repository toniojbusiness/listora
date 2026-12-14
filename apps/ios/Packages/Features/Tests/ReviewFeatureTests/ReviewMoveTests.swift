import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import ReviewFeature

// An invented client; no real person's details.

/// "Move to another client or My own" on the review (docs/features/review.md): when it is
/// offered, what the clients' item sheet is handed, and the review after the item moved.
@MainActor
struct ReviewMoveTests {
    private func item(
        ownership: Schemas.KnownItemOwnership,
        client number: Int? = nil,
        code: String? = nil,
        version: Int64 = 3,
    ) -> Schemas.Item {
        var item = Fixtures.item()
        item.version = version
        item.ownership = .init(value1: ownership, value2: ownership.rawValue)
        item.client = number.map {
            .init(
                id: "client-\($0)",
                number: Int32($0),
                name: $0 == 1 ? "Jane Roe" : "Sam Poe",
                codeLetters: $0 == 1 ? "JR" : "SP",
                color: .init(value1: .cobalt, value2: "cobalt"),
            )
        }
        item.clientCode = code
        return item
    }

    @Test
    func `a client's item can always be moved, without asking whether there are clients`() async {
        let harness = ReviewFlowHarness()
        let model = harness.model()
        model.item = item(ownership: .client, client: 1, code: "JR003")

        await model.checkClients()

        #expect(model.offersMove)
        #expect(model.ownershipLabel == nil, "the client's tags say whose it is")
        #expect(await harness.service.clientChecks == 0)
    }

    @Test
    func `the seller's own item can be moved only in an account with clients`() async {
        let harness = ReviewFlowHarness()
        let model = harness.model()
        model.item = item(ownership: .own)
        #expect(!model.offersMove, "nothing is offered before the account's clients are known")

        await model.checkClients()
        #expect(!model.offersMove)
        #expect(model.ownershipLabel == "My own")

        let withClients = ReviewFlowHarness()
        await withClients.service.setHasClients([.success(true)])
        let other = withClients.model()
        other.item = item(ownership: .own)
        await other.checkClients()
        await other.checkClients()

        #expect(other.offersMove)
        #expect(await withClients.service.clientChecks == 1, "asked once")
    }

    @Test
    func `a failed read of the clients offers no move, and is asked again`() async {
        let harness = ReviewFlowHarness()
        await harness.service.setHasClients([.failure(.networkUnavailable), .success(true)])
        let model = harness.model()
        model.item = item(ownership: .unsorted)

        await model.checkClients()
        #expect(!model.offersMove)
        #expect(model.ownershipLabel == "To sort")

        await model.checkClients()
        #expect(model.offersMove)
    }

    @Test
    func `the clients' item sheet is handed the item as the lists name it, with whose it is`() {
        let reviewed = item(ownership: .client, client: 1, code: "JR003")

        let summary = Schemas.ItemSummary(reviewing: reviewed)

        #expect(summary.id == reviewed.id)
        #expect(summary.sku == reviewed.sku)
        #expect(summary.title == reviewed.details.title)
        #expect(summary.coverPhoto == reviewed.photos.first)
        #expect(summary.ownership == reviewed.ownership)
        #expect(summary.client?.id == "client-1")
        #expect(summary.clientCode == "JR003")
    }

    @Test
    func `after the sheet closes the review shows the item's new owner, and saves on top of the move`() async {
        let harness = ReviewFlowHarness()
        let model = harness.model()
        model.item = item(ownership: .client, client: 1, code: "JR003", version: 3)
        // The seller moved it to Client 2 in the sheet: a new owner, code, and version.
        await harness.service.setItems([.success(item(ownership: .client, client: 2, code: "SP001", version: 4))])

        await model.ownerMayHaveChanged()

        #expect(model.owner?.client.label == "Client 2")
        #expect(model.owner?.code == "SP001")
        #expect(model.item?.version == 4)
    }

    @Test
    func `an item moved to the seller's own shows no client, and a read that fails changes nothing`() async {
        let harness = ReviewFlowHarness()
        let model = harness.model()
        model.item = item(ownership: .client, client: 1, code: "JR003")
        await harness.service.setItems([.failure(.networkUnavailable), .success(item(ownership: .own, version: 4))])

        await model.ownerMayHaveChanged()
        #expect(model.owner?.code == "JR003")

        await harness.service.setHasClients([.success(true)])
        await model.ownerMayHaveChanged()
        #expect(model.owner == nil)
        #expect(model.ownershipLabel == "My own")
        #expect(model.offersMove, "it can go back to a client")
    }
}

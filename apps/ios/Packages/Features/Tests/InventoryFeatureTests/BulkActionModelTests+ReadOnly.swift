import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// List all and a read-only account (docs/features/read-only.md): refused before anything is sent.
extension BulkActionModelTests {
    @Test
    func `a read-only account is not offered, and nothing is sent to it, a failed listing's retry included`() async {
        let service = FakeInventoryService()
        service.connectionList = [
            Fixtures.connection(.ebay, mode: "api", readOnly: true),
            Fixtures.connection(.poshmark, mode: "automation"),
        ]
        let failed = Fixtures.operation(kind: .create, status: .failed, label: "Listing failed", tone: .failed)
        var draft = listing(.ebay, id: "l1", status: .draft, actions: [])
        draft.latestOperation = failed
        let model = model(service, [item("a", sku: "AJ-1"), item("b", sku: "AJ-2", listings: [draft])])
        await model.prepare()
        let ebay = model.destinations.first { $0.id == "ebay" }
        #expect(ebay?.isAvailable == false)
        #expect(ebay?.detail == "Your eBay account is read only, so Listora won't post there. "
            + "To post, turn off Read only for eBay in Link accounts.")
        #expect(model.chosen == ["poshmark"], "only the account Listora may change is chosen")

        await model.run(.list(marketplaces: ["ebay"]))
        #expect(model.outcomes.map(\.result) == [.skipped, .skipped])
        #expect(model.outcomes.allSatisfy { $0.message == ebay?.detail })
        #expect(service.createdOn.isEmpty)
        #expect(service.requests.isEmpty)
        #expect(!service.calls.contains { $0.hasPrefix("retry") })
    }
}

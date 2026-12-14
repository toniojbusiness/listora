import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import InventoryFeature

/// An item given back to its client is not stock (docs/features/pickups.md): a bulk change never
/// posts it, and taking its listing down stays the seller's to do.
extension BulkActionModelTests {
    @Test
    func `lists and relists nothing of an item returned to its client, and still ends its listing`() async {
        let service = FakeInventoryService()
        service.connectionList = [Fixtures.connection(.ebay, mode: "api")]
        var back = item("a", sku: "AJ-1", listings: [
            listing(.ebay, id: "l1", actions: [.end]),
            listing(.poshmark, id: "l2", status: .ended, actions: [.relist]),
        ])
        back.returnedOn = "2026-06-01"

        let relist = model(service, [back])
        await relist.run(.relist)
        #expect(results(relist) == ["AJ-1 item skipped: Returned to its client, so it isn't listed."])
        #expect(relist.failedOutcomes.isEmpty)

        let list = model(service, [back])
        await list.prepare()
        await list.run(.list(marketplaces: ["depop"]))
        #expect(results(list) == ["AJ-1 depop skipped: Returned to its client, so it isn't listed."])
        #expect(service.requests.isEmpty, "nothing was sent for it")

        // Taking its listing down is still hers to do.
        let end = model(service, [back])
        await end.run(.end(.notAvailable))
        #expect(results(end) == ["AJ-1 ebay started: Ending on eBay started."])
        #expect(service.requests.map(\.0) == [.end(listingID: "l1", reason: .notAvailable)])
    }
}

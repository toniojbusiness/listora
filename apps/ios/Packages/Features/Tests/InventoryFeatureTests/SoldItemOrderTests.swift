import APIClient
import ListoraAPI
import Testing
@testable import InventoryFeature

/// The order's buttons on a sold item's own screen (docs/features/today.md, "The sold item's page").
@MainActor
struct SoldItemOrderTests {
    private static func sold() -> Schemas.Item {
        var item = Fixtures.item()
        item.status = .init(value1: .sold, value2: "sold")
        item.saleSummary = .init(
            saleId: "sale-1",
            fulfillment: .init(
                stage: .init(value1: .toPack, value2: "to_pack"),
                statusDisplay: .init(tone: .init(value1: .neutral), label: "To pack"),
                canPack: true, canShip: true, canUndoPack: false, canUndoShip: false,
            ),
            soldAt: Fixtures.date,
            salePrice: Fixtures.usd(4500),
        )
        return item
    }

    @Test
    func `one tap packs the item's order, and Undo is offered right after`() async {
        let service = FakeInventoryService()
        service.item = Self.sold()
        let model = ItemDetailModel(itemID: Fixtures.itemID, service: service, timing: .fast)
        await model.load()
        #expect(model.item?.saleSummary?.fulfillment?.steps == [.pack, .ship])
        await model.take(.pack)
        #expect(service.calls.contains("take:pack:sale-1"))
        #expect(model.toast?.message == "Packed: Levi's Trucker Denim Jacket")
        #expect(model.toast?.action?.title == "Undo")
        #expect(model.takingStep == nil)
    }

    @Test
    func `an item with no sale has no order to pack`() async {
        let service = FakeInventoryService()
        service.item = Fixtures.item()
        let model = ItemDetailModel(itemID: Fixtures.itemID, service: service, timing: .fast)
        await model.load()
        await model.take(.pack)
        #expect(!service.calls.contains { $0.hasPrefix("take:") })
        #expect(model.toast == nil)
    }
}

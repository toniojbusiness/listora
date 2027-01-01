import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import ReviewFeature

/// "Edit haul" from Edit on a saved item: the haul is saved by itself, the item is read again
/// for its new share, and what she changed on the item and has not saved yet stays.
@MainActor
struct ItemEditHaulTests {
    private let service = FakeReviewService()

    /// A saved item, ready to list, with a list price.
    private static func savedItem() -> Schemas.Item {
        var item = Fixtures.appliedItem(version: 7)
        item.status = .init(value1: .ready, value2: "ready")
        item.details.listPrice = Fixtures.usd(4500)
        item.details.cost = Fixtures.usd(1200)
        item.details.purchaseSource = "Estate sale"
        return item
    }

    private func loaded(_ item: Schemas.Item = savedItem()) async -> ItemEditModel {
        await service.setItems([.success(item)])
        let model = ItemEditModel(itemID: item.id, service: service)
        await model.load()
        return model
    }

    @Test
    func `the haul is saved by itself, and the item then has its new share with her unsaved changes kept`(
    ) async throws {
        var item = Self.savedItem()
        let haul = Fixtures.haul(added: 1)
        item.haul = haul
        item.details.cost = Fixtures.usd(167)
        item.details.purchaseSource = "Goodwill Bins"
        item.details.purchaseDate = "2026-10-26"
        await service.setHauls([haul])
        let model = await loaded(item)
        // A change of hers on the item that is not saved yet.
        model.listPriceCents = 3900

        model.beginEditingHaul()
        let editor = try #require(model.editingHaul)
        editor.totalCents = 6000
        editor.purchaseSource = "Bins on 5th"
        #expect(await editor.save() != nil)
        await model.finishEditingHaul(saved: true)

        #expect(model.editingHaul == nil)
        #expect(model.haulChanged)
        // The haul was saved by itself: nothing of the item was sent.
        #expect(await service.haulReplaces.count == 1)
        #expect(await service.replacements.isEmpty)
        // The item was read again: its share and its place follow the haul.
        #expect(model.item?.haul?.total == Fixtures.usd(6000))
        #expect(model.item?.details.cost == Fixtures.usd(200))
        #expect(model.purchaseSource == "Bins on 5th")
        // Her own change stays, and is saved on the version the haul's change left the item at.
        #expect(model.listPriceCents == 3900)
        #expect(model.hasChanges)
        #expect(await model.save())
        let sent = try #require(await service.replacements.first)
        #expect(sent.expectedVersion == 8)
        #expect(sent.details.listPrice == Fixtures.usd(3900))
        #expect(sent.details.cost == Fixtures.usd(200))
        #expect(sent.details.purchaseSource == "Bins on 5th")
    }

    @Test
    func `the haul's editor closed without saving changes nothing, and an item in no haul has none`() async {
        var item = Self.savedItem()
        let haul = Fixtures.haul()
        item.haul = haul
        await service.setHauls([haul])
        let model = await loaded(item)

        model.beginEditingHaul()
        model.editingHaul?.totalCents = 9900
        await model.finishEditingHaul(saved: false)

        #expect(model.editingHaul == nil)
        #expect(!model.haulChanged)
        #expect(!model.hasChanges)
        #expect(await service.haulReplaces.isEmpty)
        #expect(model.item?.haul?.total == Fixtures.usd(5000))

        let alone = await loaded()
        alone.beginEditingHaul()
        #expect(alone.editingHaul == nil)
    }
}

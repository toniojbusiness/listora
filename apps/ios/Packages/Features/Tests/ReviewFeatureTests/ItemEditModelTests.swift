import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import ReviewFeature

/// Edit on a saved item: what she changes is saved, what she does not touch is never written
/// over, and nothing is sent before Save.
@MainActor
struct ItemEditModelTests {
    private let service = FakeReviewService()

    /// A saved item with a list price, a cost, and where it was bought.
    private static func savedItem(version: Int64 = 7, listings: [Schemas.Listing] = []) -> Schemas.Item {
        var item = Fixtures.appliedItem(version: version)
        item.status = .init(value1: .ready, value2: "ready")
        item.details.listPrice = Fixtures.usd(4500)
        item.details.cost = Fixtures.usd(1200)
        item.details.purchaseSource = "Estate sale"
        item.details.flaws = ["Small mark on the left cuff"]
        item.listings = listings
        return item
    }

    private static func listing(_ marketplace: Schemas.KnownMarketplace, _ status: Schemas.KnownListingStatus)
        -> Schemas.Listing
    {
        .init(
            id: "listing-\(marketplace.rawValue)",
            itemId: Fixtures.itemID,
            marketplace: .init(value1: marketplace, value2: marketplace.rawValue),
            mode: .init(value1: .automation, value2: "automation"),
            status: .init(value1: status, value2: status.rawValue),
            statusDisplay: .init(tone: .init(value1: .success, value2: "success"), label: "For sale"),
            availableActions: [],
            createdAt: Fixtures.date,
            updatedAt: Fixtures.date,
        )
    }

    private func loaded(_ item: Schemas.Item = savedItem()) async -> ItemEditModel {
        await service.setItems([.success(item)])
        let model = ItemEditModel(itemID: item.id, service: service)
        await model.load()
        return model
    }

    @Test
    func `the form opens with the item as it is, and nothing to save`() async {
        let model = await loaded()
        #expect(model.phase == .editing)
        #expect(model.form?.field(.title).value == .text("Acme Outfitters flannel shirt, men's M"))
        #expect(model.listPriceCents == 4500)
        #expect(model.costCents == 1200)
        #expect(model.purchaseSource == "Estate sale")
        #expect(!model.hasChanges)
        // Save with nothing changed sends nothing.
        #expect(await model.save() == false)
        #expect(await service.replacements.isEmpty)
    }

    @Test
    func `what she changes is saved on the version she read, and the rest is sent back as it was`() async throws {
        let model = await loaded()
        model.beginEditing(.title)
        model.editing?.text = "Acme flannel shirt, red plaid, men's M"
        #expect(model.hasChanges)
        model.update(.condition, to: .text("pre_owned_excellent"))
        model.listPriceCents = 3900
        model.purchaseSource = "  Goodwill  "
        // Nothing has gone to the server yet.
        #expect(await service.replacements.isEmpty)

        #expect(await model.save())
        let sent = try #require(await service.replacements.first)
        #expect(sent.expectedVersion == 7)
        #expect(sent.status == nil)
        #expect(sent.details.title == "Acme flannel shirt, red plaid, men's M")
        #expect(sent.details.condition == .preOwnedExcellent)
        #expect(sent.details.listPrice == Fixtures.usd(3900))
        #expect(sent.details.purchaseSource == "Goodwill")
        // Untouched: her description, brand, size, flaws, cost, and the rest.
        let before = Self.savedItem().details
        #expect(sent.details.description == before.description)
        #expect(sent.details.brand == before.brand)
        #expect(sent.details.sizeLabel == before.sizeLabel)
        #expect(sent.details.flaws == before.flaws)
        #expect(sent.details.cost == before.cost)
        #expect(sent.details.upc == before.upc)
        #expect(sent.details.acceptedAnalysisId == before.acceptedAnalysisId)
        // Saved: the form holds the item as the server has it now, with nothing left to save.
        #expect(model.item?.version == 8)
        #expect(!model.hasChanges)
    }

    @Test
    func `the price to stop at and the day it was bought open as saved, change, and are the only details sent changed`(
    ) async throws {
        var item = Self.savedItem()
        item.details.floorPrice = Fixtures.usd(2000)
        item.details.purchaseDate = "2026-11-03"
        let model = await loaded(item)
        #expect(model.floorCents == 2000)
        #expect(model.purchaseDate.map(ReviewFlowModel.day) == "2026-11-03")
        #expect(!model.hasChanges)

        model.floorCents = 2500
        model.purchaseDate = ReviewFlowModel.date(fromDay: "2026-11-05")
        #expect(model.canSave)
        #expect(await model.save())
        let sent = try #require(await service.replacements.first)
        #expect(sent.details.floorPrice == Fixtures.usd(2500))
        #expect(sent.details.purchaseDate == "2026-11-05")
        #expect(sent.details.listPrice == item.details.listPrice)
        #expect(sent.details.cost == item.details.cost)
        #expect(sent.details.title == item.details.title)
    }

    @Test
    func `emptied, the price to stop at and the day are cleared`() async throws {
        var item = Self.savedItem()
        item.details.floorPrice = Fixtures.usd(2000)
        item.details.purchaseDate = "2026-11-03"
        let model = await loaded(item)
        model.floorCents = nil
        model.purchaseDate = nil
        #expect(await model.save())
        let sent = try #require(await service.replacements.first)
        #expect(sent.details.floorPrice == nil)
        #expect(sent.details.purchaseDate == nil)
    }

    @Test
    func `a price to stop at above the list price is said before Save, and nothing is sent`() async {
        var item = Self.savedItem()
        item.details.floorPrice = Fixtures.usd(4000)
        let model = await loaded(item)
        #expect(model.floorProblem == nil)
        // Lowering the list price under it is the same mistake as raising it over the price.
        model.listPriceCents = 3500
        #expect(model
            .floorProblem == "Don't sell below can't be more than the list price. Lower it, or empty it for none.")
        #expect(model.hasChanges)
        #expect(!model.canSave)
        #expect(await model.save() == false)
        #expect(await service.replacements.isEmpty)
        // Lowered with it, or emptied, the item saves.
        model.floorCents = 3000
        #expect(model.floorProblem == nil)
        #expect(model.canSave)
        #expect(await model.save())
        #expect(await service.replacements.count == 1)
    }

    @Test
    func `a price or a cost she empties is cleared, and a measurement she sets is saved`() async throws {
        let model = await loaded()
        model.costCents = nil
        model.enterMeasurement(.pitToPit, 21)
        #expect(model.hasChanges)
        #expect(await model.save())
        let sent = try #require(await service.replacements.first)
        #expect(sent.details.cost == nil)
        #expect(sent.details.listPrice == Fixtures.usd(4500))
        #expect(sent.details.measurements?.map(\.name) == ["pit_to_pit"])
        #expect(sent.details.measurements?.first?.value == 21)
    }

    @Test
    func `an item changed elsewhere meanwhile is read again and only her changes are applied to it`() async {
        let model = await loaded()
        model.update(.brand, to: .text("Acme"))
        // Someone else changed the title and the price since she opened the form.
        var newer = Self.savedItem(version: 9)
        newer.details.title = "Changed on the website"
        newer.details.listPrice = Fixtures.usd(5000)
        var saved = newer
        saved.version = 10
        saved.details.brand = "Acme"
        await service.setItems([.success(newer)])
        await service.setReplaceAnswers([
            .failure(APIFailure(statusCode: 409, code: "version_conflict", message: "Changed", retryable: false)),
            .success(saved),
        ])

        #expect(await model.save())
        let sent = await service.replacements
        #expect(sent.map(\.expectedVersion) == [7, 9])
        // Her brand goes on top of the newer item; its newer title and price are kept.
        #expect(sent.last?.details.brand == "Acme")
        #expect(sent.last?.details.title == "Changed on the website")
        #expect(sent.last?.details.listPrice == Fixtures.usd(5000))
        #expect(model.item?.version == 10)
    }

    @Test
    func `a save the server refuses says why and keeps what she typed`() async {
        let model = await loaded()
        model.update(.brand, to: .text("Acme"))
        await service.setReplaceAnswers([
            .failure(APIFailure(
                statusCode: 422,
                code: "validation_failed",
                message: "Type a shorter brand.",
                retryable: false,
            )),
        ])
        #expect(await model.save() == false)
        #expect(model.failure == "Type a shorter brand.")
        #expect(model.form?.field(.brand).value == .text("Acme"))
        #expect(model.hasChanges)
    }

    @Test
    func `the cost of an item in a haul is the haul's, and is never sent as changed`() async throws {
        var item = Self.savedItem()
        item.haul = Fixtures.haul()
        let model = await loaded(item)
        #expect(model.isInHaul)
        model.costCents = 100
        #expect(!model.hasChanges)
        model.update(.brand, to: .text("Acme"))
        #expect(await model.save())
        #expect(try #require(await service.replacements.first).details.cost == Fixtures.usd(1200))
    }

    @Test
    func `it says the change is Listora's only while the item is for sale on a shop`() async {
        let onNone = await loaded()
        #expect(onNone.shopNote == nil)
        let listed = await loaded(Self.savedItem(listings: [
            Self.listing(.depop, .active),
            Self.listing(.poshmark, .active),
            Self.listing(.ebay, .ended),
        ]))
        #expect(listed.shopNote == "This changes the item in Listora only. Its listings on Depop and Poshmark "
            + "keep the title, text, and price they have there. To change a shop's price, use Change price on "
            + "that shop's card.")
        let one = await loaded(Self.savedItem(listings: [Self.listing(.poshmark, .active)]))
        #expect(one.shopNote?.hasPrefix("This changes the item in Listora only. Its listing on Poshmark keeps") == true)
    }

    @Test
    func `an item that cannot be read says so, and Try again reads it`() async {
        await service.setItems([.failure(.networkUnavailable), .success(Self.savedItem())])
        let model = ItemEditModel(itemID: Fixtures.itemID, service: service)
        await model.load()
        #expect(model.phase == .failed(message: APIFailure.networkUnavailable.message))
        await model.load()
        #expect(model.phase == .editing)
    }
}

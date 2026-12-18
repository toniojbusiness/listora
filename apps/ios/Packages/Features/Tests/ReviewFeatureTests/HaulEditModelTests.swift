import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import ReviewFeature

/// "Edit haul", from Edit on a saved item: the haul's total, count, day and place are saved by
/// themselves, only once she taps Save, and what she does not touch is sent back as it was.
@MainActor
struct HaulEditModelTests {
    private let service = FakeReviewService()

    /// A $50 haul of 30 from Goodwill Bins on Oct 26, with 12 of its items in Listora.
    private func editor(_ haul: Schemas.Haul = Fixtures.haul(added: 12)) async -> HaulEditModel {
        await service.setHauls([haul])
        return HaulEditModel(haul: haul, service: service)
    }

    @Test
    func `the haul opens as it is, with nothing to save, and Save sends nothing`() async {
        let model = await editor()

        #expect(model.totalCents == 5000)
        #expect(model.countText == "30")
        #expect(model.purchaseSource == "Goodwill Bins")
        #expect(model.purchaseDate.map(ReviewFlowModel.day) == "2026-10-26")
        #expect(model.eachText == "$1.67 each")
        #expect(model.problem == nil)
        #expect(!model.hasChanges)
        #expect(!model.canSave)
        #expect(await model.save() == nil)
        #expect(await service.haulReplaces.isEmpty)
        #expect(model.consequence == "All 12 items of this haul that are in Listora get their new share as "
            + "their cost, and take the day and the place. Nothing changes on a shop.")
    }

    @Test
    func `a changed total is saved once, with the count, the day and the place as they were`() async throws {
        let model = await editor()
        model.totalCents = 6000
        #expect(model.eachText == "$2.00 each")
        #expect(model.canSave)

        let saved = try #require(await model.save())

        #expect(saved.total == Fixtures.usd(6000))
        let sent = await service.haulReplaces
        #expect(sent.count == 1)
        #expect(sent.first?.total == Fixtures.usd(6000))
        #expect(sent.first?.itemCount == 30)
        #expect(sent.first?.purchaseDate == "2026-10-26")
        #expect(sent.first?.purchaseSource == "Goodwill Bins")
        #expect(model.failure == nil)
    }

    @Test
    func `the count, the day and the place change, and an emptied day and place are cleared`() async throws {
        let model = await editor()
        model.countText = " 40 "
        model.purchaseDate = ReviewFlowModel.date(fromDay: "2026-11-02")
        model.purchaseSource = "  Bins on 5th  "
        #expect(await model.save() != nil)
        let changed = try #require(await service.haulReplaces.last)
        #expect(changed.total == Fixtures.usd(5000))
        #expect(changed.itemCount == 40)
        #expect(changed.purchaseDate == "2026-11-02")
        #expect(changed.purchaseSource == "Bins on 5th")

        let cleared = await editor()
        cleared.purchaseDate = nil
        cleared.purchaseSource = "   "
        #expect(cleared.hasChanges)
        #expect(await cleared.save() != nil)
        let emptied = try #require(await service.haulReplaces.last)
        #expect(emptied.purchaseDate == nil)
        #expect(emptied.purchaseSource == nil)
        #expect(emptied.itemCount == 30)
    }

    @Test
    func `a count under the items already in Listora, no count, and no total are said before Save`() async {
        let model = await editor()
        model.countText = "11"
        #expect(model.problem == "12 of this haul's items are in Listora, so it can't have fewer than 12.")
        #expect(!model.canSave)
        #expect(await model.save() == nil)
        // As many as are in Listora is fine.
        model.countText = "12"
        #expect(model.problem == nil)

        model.countText = ""
        #expect(model.problem == "Type how many items the haul had.")
        model.countText = "0"
        #expect(model.problem == "Type how many items the haul had.")
        model.countText = "a few"
        #expect(model.problem == "Type how many items the haul had.")
        model.countText = "10001"
        #expect(model.problem == "A haul can have 10,000 items at most.")
        #expect(model.eachText != nil)

        model.countText = "30"
        model.totalCents = nil
        #expect(model.problem == "Type what the whole haul cost.")
        #expect(model.eachText == nil)
        #expect(await model.save() == nil)
        #expect(await service.haulReplaces.isEmpty)
    }

    @Test
    func `the one item of a haul is named as one`() async {
        let model = await editor(Fixtures.haul(added: 1))
        #expect(model.consequence == "The item of this haul that is in Listora gets its new share as its cost, "
            + "and takes the day and the place. Nothing changes on a shop.")
    }

    @Test
    func `a refusal says why in the server's words, keeps what she typed, and the next Save goes through`() async {
        let model = await editor()
        await service.failNextReplaceHaul(.server(422, "validation_failed", "The haul can't have fewer items."))
        model.totalCents = 6000

        #expect(await model.save() == nil)
        #expect(model.failure == "The haul can't have fewer items.")
        #expect(model.totalCents == 6000)
        #expect(!model.isSaving)

        #expect(await model.save() != nil)
        #expect(model.failure == nil)
        #expect(await service.haulReplaces.count == 2)
    }
}

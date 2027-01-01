import APIClient
import ListoraAPI
import Testing
@testable import InventoryFeature

/// Undoing a "same item" answer from the item's screen (docs/features/shop-removal.md, "Undoing
/// an answer").
@MainActor
struct SameItemAnswerTests {
    private static let answer = Schemas.SameItemAnswer(
        listingId: "listing-poshmark",
        marketplace: .init(value1: .poshmark, value2: "poshmark"),
        words: "You said this Poshmark listing is the same item.",
        undoLabel: "It's a different item",
        undoExplanation: "The Poshmark listing gets an item of its own.",
    )

    private func loaded(_ service: FakeInventoryService) async -> ItemDetailModel {
        var item = Fixtures.item()
        item.sameItemAnswers = [Self.answer]
        service.item = item
        let model = ItemDetailModel(itemID: Fixtures.itemID, service: service, timing: .fast)
        await model.load()
        return model
    }

    @Test
    func `her tap undoes the answer, the item is read again without it, and the screen says where the listing is`(
    ) async {
        let service = FakeInventoryService()
        let model = await loaded(service)
        #expect(model.item?.sameItemAnswers == [Self.answer])
        service.onUndo = { service.item = Fixtures.item() }
        await model.undo(Self.answer)
        #expect(service.calls.contains("undoSameItem:listing-poshmark"))
        #expect(model.item?.sameItemAnswers == nil)
        #expect(model.toast?.message == "The Poshmark listing is on its own item now")
        #expect(model.notice == nil)
        #expect(model.busyMarketplace == nil)
    }

    @Test
    func `a refusal shows the server's words and keeps the answer`() async {
        let service = FakeInventoryService()
        let model = await loaded(service)
        service.failure = APIFailure(
            statusCode: 409,
            code: "invalid_state_transition",
            message: "Listora is still changing this listing. Answer again in a moment.",
            retryable: false,
        )
        await model.undo(Self.answer)
        #expect(model.notice == "Listora is still changing this listing. Answer again in a moment.")
        #expect(model.item?.sameItemAnswers == [Self.answer])
        #expect(model.toast == nil)
    }
}

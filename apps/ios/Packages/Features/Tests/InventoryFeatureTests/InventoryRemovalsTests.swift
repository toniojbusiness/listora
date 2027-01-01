import DesignSystem
import Testing
@testable import InventoryFeature

/// What the item screens ask before a removal: each says what happens on the shop and in
/// Listora, and what does not.
struct InventoryRemovalsTests {
    @Test
    func `ending a listing says which shop, that the item stays, and that the other shops are not touched`() {
        let ask = InventoryRemovals.endListing(shop: "Poshmark", listoraEndsIt: true)
        #expect(ask.title == "End the Poshmark listing?")
        #expect(ask.message.contains("Listora ends this item's listing on Poshmark"))
        #expect(ask.message.contains("The item stays in Listora"))
        #expect(ask.message.contains("its listings on your other shops are not touched"))
        #expect(ask.keep == "Keep it for sale")
        #expect(ask.choices.map(\.id) == ["end.soldElsewhere", "end.notAvailable"])
        #expect(ask.choices.map(\.removes) == [true, true])
        #expect(ask.choices.compactMap(InventoryRemovals.endReason) == [.soldElsewhere, .notAvailable])
    }

    @Test
    func `where she lists by hand, it says Listora only adds a task`() {
        let ask = InventoryRemovals.endListing(shop: "Vinted", listoraEndsIt: false)
        #expect(ask.message.contains("You end this listing yourself in the Vinted app"))
        #expect(ask.message.contains("changes nothing on Vinted by itself"))
    }

    @Test
    func `ending on every shop names the shops`() {
        let ask = InventoryRemovals.endAll(shops: ["Depop", "Poshmark"])
        #expect(ask.title == "End the listings on Depop and Poshmark?")
        #expect(ask.choices.map(\.id) == ["endAll.soldElsewhere", "endAll.notAvailable"])
        #expect(ask.keep == "Keep them for sale")
    }

    @Test
    func `ending the listings of chosen items says how many items, and that they stay in Listora`() {
        let many = InventoryRemovals.endListings(ofItems: 12)
        #expect(many.title == "End the listings of these 12 items?")
        #expect(many.message.contains("every listing of these 12 items that is for sale, on every shop"))
        #expect(many.message.contains("The items stay in Listora."))
        #expect(many.choices.map(\.id) == ["bulk.end.confirm"])
        let one = InventoryRemovals.endListings(ofItems: 1)
        #expect(one.title == "End this item's listings?")
        #expect(one.message.contains("The item stays in Listora."))
    }

    @Test
    func `deleting items that are on no shop says nothing changes on her shops`() {
        let ask = InventoryRemovals.delete(items: 2, listed: 0)
        #expect(ask.title == "Delete these 2 items from Listora?")
        #expect(ask.message == "Their photos and details leave Listora for good. This can't be undone. "
            + "Nothing changes on your shops.")
        #expect(ask.choices.map(\.id) == ["bulk.delete.confirm"])
        #expect(ask.keep == "Keep them")
    }

    @Test
    func `deleting an item still for sale offers to end its listings first or to leave them for sale`() {
        let ask = InventoryRemovals.delete(items: 3, listed: 1)
        #expect(ask.message.hasPrefix("1 of them is still for sale on a shop."))
        #expect(ask.message.contains("the listings then stay for sale, and Listora no longer follows them"))
        #expect(ask.choices.map(\.id) == ["bulk.delete.endFirst", "bulk.delete.leaveListings"])
        #expect(ask.choices.map(\.title) == ["End the listings, then delete", "Delete from Listora only"])
        let one = InventoryRemovals.delete(items: 1, listed: 1)
        #expect(one.title == "Delete this item from Listora?")
        #expect(one.message.hasPrefix("It is still for sale on a shop."))
        #expect(one.keep == "Keep it")
    }
}

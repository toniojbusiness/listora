import Core
import Testing

@Suite("How an item is named to the seller")
struct ItemNameTests {
    @Test
    func `an item is named by its title`() {
        #expect(ItemName.display(title: " Silk scarf ", clientCode: "JR044") == "Silk scarf")
    }

    @Test
    func `an item without a title is named by its client code`() {
        #expect(ItemName.display(title: nil, clientCode: "JR044") == "JR044")
        #expect(ItemName.display(title: "  ", clientCode: "JR044") == "JR044")
    }

    @Test
    func `beside its code an item without a title is an untitled item, not its code again`() {
        #expect(ItemName.besideCode(title: " Silk scarf ") == "Silk scarf")
        #expect(ItemName.besideCode(title: nil) == "Untitled item")
        #expect(ItemName.besideCode(title: "  ") == "Untitled item")
    }

    @Test
    func `an item with neither is an untitled item, never its system code`() {
        #expect(ItemName.display(title: nil, clientCode: nil) == "Untitled item")
    }

    @Test
    func `a line leaves out the parts the item does not have`() {
        #expect(ItemName.line("JR044", "Listed") == "JR044 · Listed")
        #expect(ItemName.line(nil, "Listed") == "Listed")
        #expect(ItemName.line(nil, "").isEmpty)
    }

    @Test
    func `a sticker prints the item's client code, and its QR code holds the link with the system code`() {
        let coded = StickerRequest(sku: "AJ-000184", title: "Silk scarf", locationCode: "B-12", clientCode: "JR044")
        #expect(coded.printedCode == "JR044")
        #expect(coded.code == "listora://item/AJ-000184")
        let plain = StickerRequest(sku: "AJ-000185", title: nil, locationCode: nil)
        #expect(plain.printedCode == nil)
        #expect(plain.code == "listora://item/AJ-000185")
        #expect(StickerRequest(binCode: "b-12", label: "Garage").printedCode == "B-12")
    }
}

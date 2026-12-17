import Core
import Foundation
import Testing

struct StickerScanTests {
    @Test
    func `an item sticker reads the same printed before the link and since`() {
        #expect(StickerScan("LISTORA:AJ-000184") == .item(sku: "AJ-000184"))
        #expect(StickerScan(" listora:aj-000184\n") == .item(sku: "AJ-000184"))
        #expect(StickerScan("listora://item/AJ-000184") == .item(sku: "AJ-000184"))
        #expect(StickerScan("LISTORA://ITEM/aj-000184/") == .item(sku: "AJ-000184"))
        #expect(StickerScan(StickerRequest(sku: "TO-000014", title: nil, locationCode: nil).code) ==
            .item(sku: "TO-000014"))
    }

    @Test
    func `a bin sticker is a bin, never an item`() {
        #expect(StickerScan("LISTORA-BIN:B-12") == .bin(code: "B-12"))
        #expect(StickerScan("listora-bin:shelf  3") == .bin(code: "SHELF 3"))
        #expect(StickerScan(StickerRequest(binCode: "b-12", label: nil).code) == .bin(code: "B-12"))
        #expect(StickerScan("LISTORA-BIN:") == .other("LISTORA-BIN:"))
    }

    @Test
    func `anything else is not a Listora sticker, and is kept as it was read`() {
        #expect(StickerScan("9400111899223100012345") == .other("9400111899223100012345"))
        #expect(StickerScan(" https://example.com/item/AJ-000184 ") == .other("https://example.com/item/AJ-000184"))
        // A code the seller reads (her client code) is not what a sticker's QR code holds.
        #expect(StickerScan("TO014") == .other("TO014"))
        #expect(StickerScan("LISTORA:") == .other("LISTORA:"))
        #expect(StickerScan("LISTORA:AJ-184") == .other("LISTORA:AJ-184"))
        #expect(StickerScan("listora://invite/K7QD3M9PXW2TH8RA") == .other("listora://invite/K7QD3M9PXW2TH8RA"))
        #expect(StickerScan("listora://item/AJ-000184/extra") == .other("listora://item/AJ-000184/extra"))
    }

    @Test
    func `the link and the older form name the same item, and an item sticker is never a bin`() {
        #expect(StickerScan.itemLink(sku: "AJ-000184") == "listora://item/AJ-000184")
        #expect(StickerScan.itemCode(sku: "AJ-000184") == "LISTORA:AJ-000184")
        #expect(StickerScan.itemCode(scanned: "listora://item/AJ-000184") == "LISTORA:AJ-000184")
        #expect(StickerScan.itemCode(scanned: "LISTORA:AJ-000184") == "LISTORA:AJ-000184")
        #expect(StickerScan.itemCode(scanned: "9400111899223100012345") == "9400111899223100012345")
        #expect(BinCode.scanned(StickerScan.itemLink(sku: "AJ-000184")) == nil)
        #expect(BinCode.scanned(StickerScan.itemCode(sku: "AJ-000184")) == nil)
    }

    @Test
    func `the Camera's link opens the item it names, and no other link does`() throws {
        #expect(try StickerScan.itemSKU(in: #require(URL(string: "listora://item/AJ-000184"))) == "AJ-000184")
        #expect(try StickerScan.itemSKU(in: #require(URL(string: "LISTORA://Item/aj-000184"))) == "AJ-000184")
        #expect(try StickerScan.itemSKU(in: #require(URL(string: "listora://invite/K7QD3M9PXW2TH8RA"))) == nil)
        #expect(try StickerScan.itemSKU(in: #require(URL(string: "https://example.com/item/AJ-000184"))) == nil)
        #expect(try StickerScan.itemSKU(in: #require(URL(string: "listora://item/"))) == nil)
    }
}

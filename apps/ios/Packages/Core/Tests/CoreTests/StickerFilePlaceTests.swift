import Core
import Testing

/// Where a saved sticker goes and what its file is called (docs/features/pack-check.md, "Saving a
/// sticker as a file").
struct StickerFilePlaceTests {
    @Test(arguments: [
        ("JR008", "JR", "8.pdf"),
        ("JR009", "JR", "9.pdf"),
        ("JR010", "JR", "10.pdf"),
        ("TW025", "TW", "25.pdf"),
        ("JR1000", "JR", "1000.pdf"),
        ("ABCD100", "ABCD", "100.pdf"),
    ])
    func `a client code's file is its number without the letters and leading zeros, in the letters' folder`(
        code: String, folder: String, file: String,
    ) {
        let place = StickerFilePlace(clientCode: code, sku: "AJ-000184")
        #expect(place.folder == folder)
        #expect(place.fileName() == file)
        #expect(place.path() == "Listora Stickers/\(folder)/\(file)")
    }

    @Test func `the same number of two clients lands in two folders`() {
        let first = StickerFilePlace(clientCode: "JR008", sku: "AJ-000184")
        let second = StickerFilePlace(clientCode: "TW008", sku: "AJ-000185")
        #expect(first.fileName() == second.fileName())
        #expect(first.path() == "Listora Stickers/JR/8.pdf")
        #expect(second.path() == "Listora Stickers/TW/8.pdf")
    }

    @Test func `an item with no client code is saved in My stock under its own Listora code`() {
        #expect(StickerFilePlace(clientCode: nil, sku: "AJ-000184").path() == "Listora Stickers/My stock/AJ-000184.pdf")
        #expect(StickerFilePlace(clientCode: "  ", sku: "AJ-000184").folder == "My stock")
        let sticker = StickerRequest(sku: "AJ-000185", title: "Silk scarf", locationCode: "B-12")
        #expect(StickerFilePlace(sticker).path() == "Listora Stickers/My stock/AJ-000185.pdf")
    }

    @Test func `the place of a sticker is its client code's`() {
        let sticker = StickerRequest(sku: "AJ-000184", title: "Silk scarf", locationCode: nil, clientCode: "JR044")
        #expect(StickerFilePlace(sticker).path() == "Listora Stickers/JR/44.pdf")
    }

    @Test func `a second file of one name says so in its name`() {
        let place = StickerFilePlace(clientCode: "JR008", sku: "AJ-000184")
        #expect(place.fileName(copy: 2) == "8 (2).pdf")
        #expect(place.path(copy: 3) == "Listora Stickers/JR/8 (3).pdf")
    }

    @Test func `letters in small type and a number of zeros still make a name`() {
        #expect(StickerFilePlace(clientCode: "jr008", sku: "AJ-000184").path() == "Listora Stickers/JR/8.pdf")
        #expect(StickerFilePlace(clientCode: "JR000", sku: "AJ-000184").fileName() == "0.pdf")
    }

    @Test func `a code that is not letters then a number is saved whole, and a name is always a file's`() {
        let odd = StickerFilePlace(clientCode: "JR-8/A", sku: "AJ-000184")
        #expect(odd.path() == "Listora Stickers/Other codes/JR-8-A.pdf")
        #expect(StickerFilePlace(clientCode: nil, sku: "../a:b").fileName() == "-a-b.pdf")
        #expect(StickerFilePlace(clientCode: nil, sku: "").fileName() == "sticker.pdf")
    }
}

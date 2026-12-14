import Core
import Foundation
import PDFKit
import Testing
@testable import PackCheckFeature

/// The words Pack check prints (docs/features/clients.md): an item is named by its client code
/// when it has one, and its system code is only inside the sticker's QR code.
@MainActor
struct PrintedWordsTests {
    private func words(_ pdf: Data) throws -> String {
        try #require(PDFDocument(data: pdf)?.string)
    }

    @Test func `an item's sticker prints its client code in words, never its system code`() throws {
        let coded = try words(StickerSheet.pdf(
            [StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "B-12", clientCode: "JR044")],
            format: .roll225x125,
        ))
        #expect(coded.contains("JR044"))
        #expect(coded.contains("Bin B-12"))
        #expect(!coded.contains("AJ-000184"))
    }

    @Test func `the sticker of an item without a client code has no code in words`() throws {
        let plain = try words(StickerSheet.pdf(
            [StickerRequest(sku: "AJ-000185", title: "Shaka Wear tee", locationCode: "B-12")],
            format: .roll225x125,
        ))
        #expect(plain.contains("Bin B-12"))
        #expect(!plain.contains("AJ-000185"))
    }

    @Test func `a bin's sticker still prints the bin's own code`() throws {
        let bin = try words(StickerSheet.pdf([StickerRequest(binCode: "b-12", label: "Garage")], format: .roll225x125))
        #expect(bin.contains("B-12"))
    }

    @Test func `a packing slip prints an item's client code under its title, or no code`() throws {
        let slip = PackingSlip(
            buyerFirstName: "Sarah",
            orderNumber: "m61572195470",
            marketplace: "Mercari",
            items: [
                .init(title: "Nike sports bra", clientCode: "JR044", photo: nil),
                .init(title: "Levi's jeans", clientCode: nil, photo: nil),
            ],
        )
        let printed = try words(slip.pdf(format: .label4x6))
        #expect(printed.contains("JR044"))
        #expect(printed.contains("Levi's jeans"))
    }
}

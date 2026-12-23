import Core
import Foundation
import Testing

/// Many stickers at once (docs/features/pack-check.md, "Saving many stickers"): their order, the
/// sentence at the end, and a combined PDF's name.
struct StickerBatchTests {
    private func place(_ code: String?, _ sku: String = "AJ-000001") -> StickerFilePlace {
        StickerFilePlace(clientCode: code, sku: sku)
    }

    @Test func `code order is client by client, each client's numbers as numbers, the seller's own stock last`() {
        let places = [
            place(nil, "AJ-000200"), place("TW002"), place("JR010"), place("JR9A"), place("JR009"),
            place("TW001"), place(nil, "AJ-000030"), place("JR1000"), place("JR008"),
        ]
        let ordered = places.sorted(by: StickerFilePlace.inCodeOrder).map { $0.path() }
        #expect(ordered == [
            "Listora Stickers/JR/8.pdf",
            "Listora Stickers/JR/9.pdf",
            "Listora Stickers/JR/10.pdf",
            "Listora Stickers/JR/1000.pdf",
            "Listora Stickers/TW/1.pdf",
            "Listora Stickers/TW/2.pdf",
            "Listora Stickers/Other codes/JR9A.pdf",
            "Listora Stickers/My stock/AJ-000030.pdf",
            "Listora Stickers/My stock/AJ-000200.pdf",
        ])
    }

    @Test func `the sentence counts the stickers in each folder`() {
        let janes = (1 ... 30).map { place(String(format: "JR%03d", $0)) }
        let theos = (1 ... 12).map { place(String(format: "TW%03d", $0)) }
        let both = StickerBatchSummary(theos + janes)
        #expect(both.count == 42)
        #expect(both.groups.map(\.folder) == ["JR", "TW"])
        #expect(both.sentence == "Saved 42 stickers: 30 in JR, 12 in TW.")
        #expect(StickerBatchSummary(janes).sentence == "Saved 30 stickers in JR.")
        #expect(StickerBatchSummary([place("JR008")]).sentence == "Saved 1 sticker in JR.")
        #expect(StickerBatchSummary([place("JR008"), place(nil)])
            .sentence == "Saved 2 stickers: 1 in JR, 1 in My stock.")
    }

    @Test func `one PDF of them all is named for what it holds and the day`() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
        // 2026-12-22 23:30 in Los Angeles is already the 23rd in UTC: the day is the seller's.
        let day = try #require(calendar.date(from: DateComponents(
            year: 2026,
            month: 12,
            day: 22,
            hour: 23,
            minute: 30,
        )))
        let summary = StickerBatchSummary((1 ... 30).map { place(String(format: "JR%03d", $0)) } + [place("TW001")])
        #expect(summary.fileName(on: day, calendar: calendar) == "31 stickers - JR, TW - 2026-12-22")

        let many = StickerBatchSummary(["AB", "CD", "EF", "GH", "IJ", "KL"].map { place("\($0)001") } + [place(nil)])
        #expect(many.fileName(on: day, calendar: calendar) == "7 stickers - AB, CD, EF, GH and 3 more - 2026-12-22")
        let own = StickerBatchSummary([place(nil)])
        #expect(own.fileName(on: day, calendar: calendar) == "1 sticker - My stock - 2026-12-22")
    }
}

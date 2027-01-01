import APIClient
import Core
import Foundation
import Testing
@testable import PackCheckFeature

/// Inventory's answer for a system code, and the codes it was asked for.
@MainActor
final class FoundItems {
    var ids = ["AJ-000184": "item-1"]
    var failure: APIFailure?
    private(set) var asked: [String] = []

    func find(_ sku: String) async throws(APIFailure) -> String? {
        asked.append(sku)
        if let failure {
            self.failure = nil
            throw failure
        }
        return ids[sku]
    }
}

/// Scan a sticker (docs/features/pack-check.md): what a scan opens, and what it says when it
/// opens nothing.
@MainActor
struct StickerLookupTests {
    let bins = FakeBins()
    let items = FoundItems()
    let defaults: UserDefaults

    init() throws {
        defaults = try #require(UserDefaults(suiteName: "StickerLookupTests-\(UUID().uuidString)"))
    }

    private func lookup(signedIn: Bool = true) -> StickerLookupModel {
        StickerLookupModel(
            bins: bins,
            findItem: { [items] sku async throws(APIFailure) in try await items.find(sku) },
            isSignedIn: { signedIn },
            defaults: defaults,
        )
    }

    @Test
    func `an item's sticker opens the item, printed before the link or since`() async {
        for sticker in ["LISTORA:AJ-000184", "listora://item/AJ-000184", " listora:aj-000184 "] {
            let model = lookup()
            await model.scanned(sticker)
            #expect(model.path == [.item(id: "item-1")])
        }
        #expect(items.asked == ["AJ-000184", "AJ-000184", "AJ-000184"])
        // It reads the bins only for a bin's sticker, and changes nothing.
        #expect(await bins.putCalls.isEmpty)
        #expect(await bins.createKeys.isEmpty)
    }

    @Test
    func `the packing table gets a newly printed sticker as stickers before the link read`() {
        let printed = StickerRequest(sku: "AJ-000184", title: "Shaka Wear tee", locationCode: "B-12").code
        #expect(printed == "listora://item/AJ-000184")
        #expect(StickerScan.itemCode(scanned: printed) == "LISTORA:AJ-000184")
        // A label, and a sticker printed before the link, go on as they were read.
        #expect(StickerScan.itemCode(scanned: "9400111899223197428490") == "9400111899223197428490")
        #expect(StickerScan.itemCode(scanned: "LISTORA:AJ-000184") == "LISTORA:AJ-000184")
    }

    @Test
    func `a bin's sticker opens the bin, and changes nothing in it`() async {
        let model = lookup()
        await model.scanned("LISTORA-BIN:b-12")
        #expect(model.path == [.bin(id: "bin-12")])
        #expect(items.asked.isEmpty)
        #expect(await bins.putCalls.isEmpty)
        #expect(await bins.takeOutCalls.isEmpty)
        #expect(await bins.createKeys.isEmpty)
        #expect(await bins.specs.map(\.code) == ["B-3", "B-12"])
    }

    @Test
    func `anything else says what it read and that it is not a Listora sticker, asking the server nothing`() async {
        let model = lookup()
        await model.scanned("9400111899223197428490")
        #expect(model.path.isEmpty)
        #expect(model.phase == .problem(.notASticker("9400111899223197428490")))
        #expect(StickerLookupModel.Problem.notASticker("9400111899223197428490")
            .title == "That is not a Listora sticker")
        #expect(StickerLookupModel.Problem.notASticker("9400111899223197428490").message
            == "It reads \"9400111899223197428490\". Listora stickers are the ones you print from an "
            + "item's screen or a bin's screen.")
        #expect(items.asked.isEmpty)
        // A long code is cut short, never a wall of text.
        let long = String(repeating: "7", count: 200)
        #expect(StickerLookupModel.Problem.notASticker(long).message.count < 160)
    }

    @Test
    func `a sticker for an item or a bin Listora does not have says so`() async {
        let model = lookup()
        await model.scanned("LISTORA:AJ-000999")
        #expect(model.phase == .problem(.noItem))
        #expect(model.path.isEmpty)
        model.scanAgain()
        await model.scanned("LISTORA-BIN:B-40")
        #expect(model.phase == .problem(.noBin("B-40")))
        #expect(StickerLookupModel.Problem.noBin("B-40").title == "Listora has no bin B-40")
        #expect(model.path.isEmpty)
        // It never makes the bin it did not find.
        #expect(await bins.createKeys.isEmpty)
    }

    @Test
    func `a failed lookup says why, and the next scan of the sticker opens the item`() async {
        let model = lookup()
        items.failure = .networkUnavailable
        await model.scanned("LISTORA:AJ-000184")
        #expect(model.phase == .problem(.failed(APIFailure.networkUnavailable.message)))
        #expect(model.path.isEmpty)
        let round = model.round
        model.scanAgain()
        #expect(model.phase == .scanning)
        // A new camera: the one before read its one code.
        #expect(model.round == round + 1)
        await model.scanned("LISTORA:AJ-000184")
        #expect(model.path == [.item(id: "item-1")])
        // The same for the bins.
        let other = lookup()
        await bins.failNextList()
        await other.scanned("LISTORA-BIN:B-3")
        #expect(other.phase == .problem(.failed(APIFailure.networkUnavailable.message)))
    }

    @Test
    func `signed out, a sticker asks for a sign-in and the server is not asked`() async {
        let model = lookup(signedIn: false)
        await model.scanned("LISTORA:AJ-000184")
        #expect(model.phase == .problem(.signedOut))
        #expect(items.asked.isEmpty)
        // What is not a sticker says so either way.
        model.scanAgain()
        await model.scanned("hello")
        #expect(model.phase == .problem(.notASticker("hello")))
    }

    @Test
    func `back from the item, the scanner reads the next sticker`() async {
        let model = lookup()
        await model.scanned("LISTORA:AJ-000184")
        #expect(model.phase == .looking)
        // A second code read while the item is opening or open is dropped.
        await model.scanned("LISTORA-BIN:B-3")
        #expect(model.path == [.item(id: "item-1")])
        model.path = []
        model.scanAgain()
        await model.scanned("LISTORA-BIN:B-3")
        #expect(model.path == [.bin(id: "bin-3")])
    }

    @Test
    func `what the sticker is for shows until the seller has read it, then never again`() {
        let first = lookup()
        #expect(first.explainsSticker)
        #expect(StickerPurpose.sentences == "The sticker goes on the item's bag. Scanning it opens the item in "
            + "Listora, and when you pack, scanning it with the shipping label makes sure the right item goes "
            + "in the right package.")
        first.gotIt()
        #expect(!first.explainsSticker)
        #expect(!lookup().explainsSticker)
        PackCheckEnvironment.resetLocalData(defaults: defaults)
        #expect(lookup().explainsSticker)
    }
}

import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import PackCheckFeature

@MainActor
struct PullItemsTests {
    let server = FakePulls()
    let played = PlayedFeedback()
    let clock = TestClock()

    func model() -> PullItemsModel {
        PullItemsModel(service: server, feedback: played.play, now: { [clock] in clock.now })
    }

    @Test
    func `a scan of a sold item says so, marks it, and the list counts down`() async {
        let model = model()
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.list?.toPull == 2)
        #expect(model.list?.bins.map(\.title) == ["Bin B-12", "Not in a bin"])

        await model.scanned("LISTORA:AJ-000184")

        #expect(model.answer?.verdict.value1 == .pulled)
        #expect(model.answer?.headline == "Sold on Depop on Dec 15. Ready to pack.")
        #expect(model.answer?.detail == "Packing it needs only its shipping label.")
        #expect(model.answer?.canPutBack == true)
        #expect(played.tones == [.take])
        // The list was read again: the tee left it.
        #expect(model.list?.toPull == 1)
        #expect(model.list?.bins.map(\.title) == ["Not in a bin"])
        #expect(await server.pulled == ["tee"])
    }

    @Test
    func `an item that has not sold is a stop, and nothing is marked`() async {
        let model = model()
        await model.load()
        await model.scanned("jr 20")

        #expect(model.answer?.verdict.value1 == .notSold)
        #expect(model.answer?.headline == "This one has not sold. Leave it on the shelf.")
        #expect(model.answer?.canPutBack == false)
        #expect(played.tones == [.leave])
        #expect(await server.pulled.isEmpty)
        #expect(model.list?.toPull == 2)
    }

    @Test
    func `the screen stays open for the next scan, each answered in turn`() async {
        let model = model()
        await model.load()
        await model.scanned("LISTORA:AJ-000184")
        await model.scanned("9400111899223197428490")
        await model.scanned("LISTORA:AJ-000185")

        #expect(model.answer?.verdict.value1 == .pulled)
        #expect(model.answer?.item?.itemId == "item-dress")
        #expect(played.tones == [.take, .note, .take])
        #expect(model.list?.toPull == 0)
        #expect(model.list?.summary == "Everything is pulled. 2 orders are ready to pack.")
        #expect(model.list?.bins.isEmpty == true)
    }

    @Test
    func `a sticker the camera still sees is one scan, and a new scan once it was shown a while`() async {
        let model = model()
        await model.load()
        await model.scanned("LISTORA:AJ-000184")
        await model.scanned("LISTORA:AJ-000184")
        clock.now += 1
        await model.scanned(" LISTORA:AJ-000184 ")
        #expect(await server.pullCalls.count == 1)
        #expect(model.answer?.verdict.value1 == .pulled)

        // Held up again later: the server says it was pulled already, and changes nothing.
        clock.now += PullItemsModel.sameCodePause
        await model.scanned("LISTORA:AJ-000184")
        #expect(await server.pullCalls.count == 2)
        #expect(model.answer?.verdict.value1 == .alreadyPulled)
        #expect(played.tones == [.take, .note])
    }

    @Test
    func `putting it back undoes the last pull with one tap, and the same sticker can be pulled again at once`() async {
        let model = model()
        await model.load()
        await model.scanned("LISTORA:AJ-000184")
        await model.putBack()

        #expect(await server.putBackCalls == ["sale-tee/item-tee"])
        #expect(model.answer?.verdict.value1 == .putBack)
        #expect(model.answer?.headline == "Put back. It is to pull again.")
        #expect(model.answer?.canPutBack == false)
        #expect(model.list?.toPull == 2)
        // Nothing more to put back.
        await model.putBack()
        #expect(await server.putBackCalls.count == 1)

        // The same sticker, a moment later, is a new pull.
        await model.scanned("LISTORA:AJ-000184")
        #expect(model.answer?.verdict.value1 == .pulled)
        #expect(await server.pulled == ["tee"])
    }

    @Test
    func `a pull found by a second scan can be put back too, and a refusal says why`() async {
        let model = model()
        await model.load()
        await model.scanned("LISTORA:AJ-000184")
        clock.now += PullItemsModel.sameCodePause
        await model.scanned("jr14")
        #expect(model.answer?.verdict.value1 == .alreadyPulled)

        await server.failNextPutBack()
        await model.putBack()
        #expect(model.error == "This order is already packed. Unpack it first, then put the item back.")
        #expect(model.answer?.verdict.value1 == .alreadyPulled)

        await model.putBack()
        #expect(model.error == nil)
        #expect(model.answer?.verdict.value1 == .putBack)
    }

    @Test
    func `a scan that did not reach the server says so, and Try again is the same scan`() async {
        let model = model()
        await model.load()
        await server.failNextPull()
        await model.scanned("LISTORA:AJ-000184")

        #expect(model.answer == nil)
        #expect(model.error != nil)
        #expect(model.failedCode == "LISTORA:AJ-000184")
        #expect(played.tones.isEmpty)

        await model.retry()
        #expect(model.error == nil)
        #expect(model.failedCode == nil)
        #expect(model.answer?.verdict.value1 == .pulled)
        let calls = await server.pullCalls
        #expect(calls.count == 2)
        #expect(calls[0].key == calls[1].key)

        // The next scan of another code has a key of its own.
        await model.scanned("LISTORA:AJ-000185")
        #expect(await server.pullCalls.last?.key != calls[0].key)
    }

    @Test
    func `with Pack check off the screen says so in the server's words, and a scan pulls nothing`() async {
        await server.setEnabled(false)
        let model = model()
        await model.load()

        #expect(model.isOff)
        #expect(
            model.list?.summary
                == "Pack check is off. Turn it on in Settings, under Pack check, to pull your sold items.",
        )
        await model.scanned("LISTORA:AJ-000184")
        #expect(model.answer?.verdict.value1 == .off)
        #expect(model.answer?.headline == "Pack check is off.")
        #expect(await server.pulled.isEmpty)
    }

    @Test
    func `a list that could not be read says why, and a later failed read keeps what it shows`() async {
        await server.failNextList()
        let model = model()
        await model.load()
        #expect(model.phase == .failed(message: APIFailure.networkUnavailable.message))

        await model.load()
        #expect(model.phase == .loaded)
        await server.failNextList()
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.list?.toPull == 2)
    }

    @Test
    func `signed out, nothing is read`() async {
        let model = PullItemsModel(service: server, isSignedIn: { false }, feedback: played.play)
        await model.load()
        #expect(model.phase == .signedOut)
        #expect(model.list == nil)
    }
}

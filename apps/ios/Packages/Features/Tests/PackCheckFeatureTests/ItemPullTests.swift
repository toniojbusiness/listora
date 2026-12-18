import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import PackCheckFeature

/// The item screen's part of pulling (``ItemPullModel``): what an item opened from its sticker
/// shows, and "Ready to pack" set from there.
@MainActor
struct ItemPullTests {
    let server = FakePulls()
    let played = PlayedFeedback()

    func model(sku: String) -> ItemPullModel {
        ItemPullModel(sku: sku, service: server, feedback: played.play)
    }

    @Test
    func `an item that sold and waits to ship says so, and only reads until she taps`() async {
        let model = model(sku: "AJ-000184")
        #expect(!model.isShown)

        await model.load()

        #expect(model.isShown)
        #expect(model.standing?.verdict.value1 == .toPull)
        #expect(model.standing?.headline == "Sold on Depop on Dec 15. It needs to ship.")
        #expect(model.standing?.canPull == true)
        // The sticker's own form, whichever the item was opened by.
        #expect(await server.checks == ["LISTORA:AJ-000184"])
        #expect(await server.pullCalls.isEmpty)
        #expect(await server.pulled.isEmpty)
        #expect(played.tones.isEmpty)
    }

    @Test
    func `a tap on Ready to pack marks the item pulled once, and then it can be put back`() async {
        let model = model(sku: "AJ-000184")
        await model.load()

        await model.pull()

        #expect(model.standing?.verdict.value1 == .pulled)
        #expect(model.standing?.headline == "Sold on Depop on Dec 15. Ready to pack.")
        #expect(model.standing?.canPutBack == true)
        #expect(await server.pulled == ["tee"])
        #expect(played.tones == [.take])
        // Already pulled: a second tap sends nothing.
        await model.pull()
        #expect(await server.pullCalls.count == 1)

        await model.putBack()
        #expect(await server.putBackCalls == ["sale-tee/item-tee"])
        #expect(model.standing?.verdict.value1 == .putBack)
        #expect(await server.pulled.isEmpty)
        // Put back, it can be marked again from the same screen.
        #expect(model.isShown)
        await model.pull()
        #expect(model.standing?.verdict.value1 == .pulled)
        #expect(await server.pulled == ["tee"])
    }

    @Test
    func `a Ready to pack that did not reach the server says so, and the next tap is the same pull`() async {
        let model = model(sku: "AJ-000184")
        await model.load()
        await server.failNextPull()

        await model.pull()
        #expect(model.error == APIFailure.networkUnavailable.message)
        #expect(model.standing?.verdict.value1 == .toPull)

        await model.pull()
        #expect(model.error == nil)
        #expect(model.standing?.verdict.value1 == .pulled)
        let calls = await server.pullCalls
        #expect(calls.count == 2)
        #expect(calls[0].key == calls[1].key)
    }

    @Test
    func `an item that has not sold shows nothing of pulling, and nothing can be marked`() async {
        let model = model(sku: "AJ-000186")
        await model.load()

        #expect(!model.isShown)
        await model.pull()
        await model.putBack()
        #expect(await server.pullCalls.isEmpty)
        #expect(await server.putBackCalls.isEmpty)
    }

    @Test
    func `with Pack check off the item shows nothing of pulling`() async {
        await server.setEnabled(false)
        let model = model(sku: "AJ-000184")
        await model.load()

        #expect(!model.isShown)
        await model.pull()
        #expect(await server.pullCalls.isEmpty)
    }
}

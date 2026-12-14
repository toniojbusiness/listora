import APIClient
import Foundation
import Testing
@testable import ClientUpdatesFeature

/// Opening, sending, copying, and logging a client's update.
@MainActor
struct ClientUpdateModelTests {
    @Test
    func `it reads the client's update in the seller's time zone and shows their own way`() async {
        let service = FakeClientUpdatesService(update: makeUpdate(channel: .email))
        let model = makeModel(service)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.channel == .email)
        #expect(model.words == service.update.emailBody)
        #expect(service.calls == [.update("client-jane", timeZone: newYork)])
    }

    @Test
    func `signed out it asks for nothing`() async {
        let service = FakeClientUpdatesService()
        let session = Session()
        session.isSignedIn = false
        let model = makeModel(service, session: session)
        await model.load()
        #expect(model.phase == .signedOut)
        #expect(model.update == nil)
        #expect(service.calls.isEmpty)
    }

    @Test
    func `a failed read says why, and a second read recovers`() async {
        let service = FakeClientUpdatesService()
        service.fail("update", with: failure("The server is resting."))
        let model = makeModel(service)
        await model.load()
        #expect(model.phase == .failed(message: "The server is resting."))
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.update != nil)
    }

    @Test
    func `opening a text hands Messages the words and the client's number`() async {
        let service = FakeClientUpdatesService()
        let model = makeModel(service)
        await model.load()
        await model.open()
        #expect(model.draft == ComposeDraft(
            channel: .text, recipient: "+1 555 010 0199", subject: nil, body: service.update.text,
        ))
        // Nothing is logged until the seller sends it.
        #expect(!service.calls.contains {
            if case .recordSent = $0 {
                true
            } else {
                false
            }
        })
    }

    @Test
    func `a text the seller sent is logged by text, once, and the list is told`() async {
        let service = FakeClientUpdatesService()
        var changes = 0
        let model = makeModel(service) { changes += 1 }
        await model.load()
        await model.open()
        await model.finishedComposing(.sent)
        #expect(model.draft == nil)
        #expect(service.calls.last == .recordSent("client-jane", .text, key: "key-1"))
        #expect(model.update?.sent.map(\.via) == [.text])
        #expect(model.update?.due.isDue == false)
        #expect(model.notice == .done("Sent by text. Logged for today."))
        #expect(changes == 1)
    }

    @Test
    func `a message sent after the system took its sheet down is still logged by its own way`() async {
        let service = FakeClientUpdatesService()
        let model = makeModel(service)
        await model.load()
        await model.open()
        model.draft = nil
        await model.finishedComposing(.sent, of: .text)
        #expect(service.update.sent.map(\.via) == [.text])
    }

    @Test
    func `a message the seller closed, or one that failed, is not logged`() async {
        let service = FakeClientUpdatesService()
        let model = makeModel(service)
        await model.load()

        await model.open()
        await model.finishedComposing(.cancelled)
        #expect(model.draft == nil)
        #expect(model.notice == nil)

        await model.open()
        await model.finishedComposing(.failed)
        #expect(model.notice == .failure("The message didn't go. Try again, or copy the update."))

        #expect(service.update.sent.isEmpty)
        #expect(!service.calls.contains {
            if case .recordSent = $0 {
                true
            } else {
                false
            }
        })
    }

    @Test
    func `an email goes through Mail with its subject, and a saved draft is not logged`() async {
        let service = FakeClientUpdatesService()
        let model = makeModel(service)
        await model.load()
        await model.choose(.email)
        await model.open()
        #expect(model.draft == ComposeDraft(
            channel: .email,
            recipient: "jane.roe@example.com",
            subject: "Update on your items, Dec 13",
            body: service.update.emailBody,
        ))
        await model.finishedComposing(.saved)
        #expect(model.notice == .done("Saved as a draft in Mail. It isn't logged as sent."))
        #expect(service.update.sent.isEmpty)

        await model.open()
        await model.finishedComposing(.sent)
        #expect(service.update.sent.map(\.via) == [.email])
    }

    @Test
    func `with no account in Mail the email opens in the mail app, and is not logged by itself`() async throws {
        let service = FakeClientUpdatesService()
        let device = FakeUpdateDevice(canSendMail: false)
        let model = makeModel(service, device: device)
        await model.load()
        await model.choose(.email)
        await model.open()
        #expect(model.draft == nil)
        let link = try #require(device.opened.first)
        #expect(link.scheme == "mailto")
        #expect(link.absoluteString.hasPrefix("mailto:jane.roe@example.com?subject=Update%20on%20your%20items"))
        #expect(model.notice == .done("Opened in your mail app. Once it's sent, tap Mark as sent."))
        #expect(service.update.sent.isEmpty)

        device.opensLinks = false
        await model.open()
        #expect(model.notice == .failure("No mail app is set up on this device. Copy the update instead."))
    }

    @Test
    func `a way this device does not have opens nothing`() async {
        let service = FakeClientUpdatesService()
        let model = makeModel(service, device: FakeUpdateDevice(canSendText: false))
        await model.load()
        #expect(model.way?.isAvailable == false)
        await model.open()
        #expect(model.draft == nil)
    }

    @Test
    func `copy copies the words shown, whatever the device can send`() async {
        let service = FakeClientUpdatesService()
        let device = FakeUpdateDevice(canSendText: false, canSendMail: false)
        let model = makeModel(service, device: device)
        await model.load()
        model.copy()
        #expect(device.copied == [service.update.text])
        #expect(model.notice == .done("Copied. Once you've sent it, tap Mark as sent."))
        // Copying is not sending.
        #expect(service.update.sent.isEmpty)

        await model.choose(.email)
        model.copy()
        #expect(device.copied.last == service.update.emailBody)
    }

    @Test
    func `mark as sent logs the update as sent another way`() async {
        let service = FakeClientUpdatesService()
        let model = makeModel(service)
        await model.load()
        await model.markSent()
        #expect(service.calls.last == .recordSent("client-jane", .other, key: "key-1"))
        #expect(model.notice == .done("Marked as sent today."))
        #expect(model.update?.sent.map(\.via) == [.other])
    }

    @Test
    func `an update that went but could not be logged is kept to log again, as one line`() async {
        let service = FakeClientUpdatesService()
        service.fail("recordSent", with: failure("No connection."))
        let model = makeModel(service)
        await model.load()
        await model.open()
        await model.finishedComposing(.sent)
        #expect(model.unlogged == .text)
        #expect(model.notice == .failure("Couldn't log it as sent: No connection."))
        #expect(service.update.sent.isEmpty)

        await model.logUnlogged()
        #expect(model.unlogged == nil)
        #expect(service.update.sent.map(\.via) == [.text])
        // The retry carries the first attempt's key, so the server makes one line of the two.
        let keys = service.calls.compactMap { call -> String? in
            if case let .recordSent(_, _, key) = call {
                key
            } else {
                nil
            }
        }
        #expect(keys == ["key-1", "key-1"])

        // The next update is a new line with a new key.
        await model.markSent()
        #expect(service.calls.last == .recordSent("client-jane", .other, key: "key-2"))
    }
}

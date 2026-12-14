import APIClient
import Foundation
import Testing
@testable import ClientUpdatesFeature

/// The way a client gets their update, and taking a line off their sent log.
@MainActor
struct ClientUpdateChoicesTests {
    @Test
    func `choosing a way the client can be reached by keeps it for them`() async {
        let service = FakeClientUpdatesService()
        var changes = 0
        let model = makeModel(service) { changes += 1 }
        await model.load()
        await model.choose(.email)
        #expect(model.channel == .email)
        #expect(service.calls.last == .setChannel("client-jane", .email))
        #expect(service.update.channel == .email)
        #expect(changes == 1)

        // Choosing the way they already have asks for nothing.
        await model.choose(.email)
        #expect(service.calls.count(where: {
            if case .setChannel = $0 {
                true
            } else {
                false
            }
        }) == 1)
    }

    @Test
    func `choosing a way the profile cannot reach shows why, and keeps nothing`() async {
        let service = FakeClientUpdatesService(
            update: makeUpdate(channel: .text, reach: [UpdateReach(channel: .text, address: "+1 555 010 0199")]),
        )
        let model = makeModel(service)
        await model.load()
        await model.choose(.email)
        #expect(model.channel == .email)
        #expect(model.way?.isAvailable == false)
        #expect(model.way?.detail == "Client 1 has no email address. Add one on their profile to email them.")
        #expect(!service.calls.contains {
            if case .setChannel = $0 {
                true
            } else {
                false
            }
        })
        // The words are still there to copy.
        #expect(model.words == service.update.emailBody)
    }

    @Test
    func `a way that could not be kept says so, and still shows its words`() async {
        let service = FakeClientUpdatesService()
        service.fail("setChannel", with: failure("No connection."))
        let model = makeModel(service)
        await model.load()
        await model.choose(.email)
        #expect(model.channel == .email)
        #expect(model.notice == .failure("Couldn't keep email as their way: No connection."))
        #expect(service.update.channel == .text)
    }

    @Test
    func `the way the seller picked stays through a reload`() async {
        let service = FakeClientUpdatesService(
            update: makeUpdate(channel: .text, reach: [UpdateReach(channel: .text, address: "+1 555 010 0199")]),
        )
        let model = makeModel(service)
        await model.load()
        await model.choose(.email)
        await model.load()
        #expect(model.channel == .email)
    }

    @Test
    func `undo takes the line off the log, and the client is due again`() async throws {
        let service = FakeClientUpdatesService()
        var changes = 0
        let model = makeModel(service) { changes += 1 }
        await model.load()
        await model.markSent()
        let line = try #require(model.update?.sent.first)
        await model.remove(line)
        #expect(service.calls.contains(.deleteSent("client-jane", sentID: line.id)))
        #expect(model.update?.sent.isEmpty == true)
        #expect(model.update?.due.isDue == true)
        #expect(changes == 2)
    }

    @Test
    func `undo of a line already gone shows the log as it is; another failure says why`() async {
        let line = SentUpdate(id: "sent-1", sentOn: "2026-12-13", via: .text)
        let service = FakeClientUpdatesService(update: makeUpdate(due: nextWeek, sent: [line]))
        let model = makeModel(service)
        await model.load()

        service.fail("deleteSent", with: failure("No connection."))
        await model.remove(line)
        #expect(model.notice == .failure("Couldn't take it off the log: No connection."))
        #expect(model.update?.sent == [line])

        model.notice = nil
        service.update = service.update.with(due: dueToday, sent: [])
        service.fail("deleteSent", with: failure("Not found.", status: 404))
        await model.remove(line)
        #expect(model.notice == nil)
        #expect(model.update?.sent.isEmpty == true)
    }
}

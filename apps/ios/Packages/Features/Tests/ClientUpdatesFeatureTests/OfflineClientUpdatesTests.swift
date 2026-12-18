import APIClient
import Core
import Foundation
import ListoraAPI
import Testing
@testable import ClientUpdatesFeature

private typealias Schemas = Components.Schemas

private let janeOnServer = Schemas.ItemClient(
    id: "client-jane", number: 1, name: "Jane Roe", codeLetters: "JR", color: .init(value1: .coral),
)

private let dueOnServer = Schemas.ClientUpdateDue(due: true, dueOn: "2026-12-13", label: "Due today")

/// Jane's update as the server writes it, reachable by text.
private let updateOnServer = Schemas.ClientUpdate(
    client: janeOnServer,
    cadence: .init(value1: .weekly),
    due: dueOnServer,
    summary: "2 listed, 1 sold, $36.00 owed",
    channel: .init(value1: .text),
    reach: [.init(channel: .init(value1: .text), address: "+1 555 010 0199")],
    text: "Hi Jane, here's this week's update on your items.",
    email: .init(subject: "Update on your items", body: "Hi Jane, here's this week's update."),
    facts: .init(
        soldCount: 1,
        returnedCount: 0,
        owed: .init(amountCents: 3600, currency: .usd),
        owedEstimated: false,
        listedCount: 2,
        toListCount: 0,
        dueBackNowCount: 0,
        dueBackSoonCount: 0,
    ),
    sent: [],
)

/// Client updates with no connection (docs/features/offline.md): who is due one and a client's
/// written update show from what was read last, with when it was saved. The words can still be
/// opened and copied; logging an update as sent needs the server and says so.
@MainActor
struct OfflineClientUpdatesTests {
    private let server = OfflineServer()

    private var service: APIClientUpdatesService {
        APIClientUpdatesService(client: server.api.client)
    }

    private func updateModel(device: FakeUpdateDevice = FakeUpdateDevice()) -> ClientUpdateModel {
        ClientUpdateModel(client: jane, service: service, device: device, timeZone: { newYork })
    }

    private func serve() {
        server.answer("/v1/client-updates", with: Schemas.ClientUpdateList(
            data: [.init(
                client: janeOnServer,
                cadence: .init(value1: .weekly),
                due: dueOnServer,
                summary: "2 listed, 1 sold, $36.00 owed",
            )],
            dueCount: 1,
        ))
        server.answer("/v1/client-updates/client-jane", with: updateOnServer)
    }

    @Test
    func `who is due an update shows from the saved copy, and the server's again once it is back`() async throws {
        serve()
        let online = ClientUpdatesModel(service: service, timeZone: { newYork })
        await online.load()
        #expect(online.due.map(\.client.id) == ["client-jane"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = ClientUpdatesModel(service: service, timeZone: { newYork })
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.due.map(\.client.id) == ["client-jane"])
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a client's update read before shows from the saved copy, and its words can still be copied`() async {
        serve()
        let online = updateModel()
        await online.load()
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let device = FakeUpdateDevice()
        let offline = updateModel(device: device)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.words == "Hi Jane, here's this week's update on your items.")
        #expect(offline.savedCopy != nil)

        offline.copy()
        #expect(device.copied == ["Hi Jane, here's this week's update on your items."])
    }

    @Test
    func `logging an update as sent with no connection is not lost: it says so and can be logged later`() async {
        serve()
        let model = updateModel()
        await model.load()
        server.cutConnection()

        await model.markSent()

        #expect(model.unlogged == .other)
        #expect(model.notice == .failure("Couldn't log it as sent: Can't reach Listora. Check that you are online."))
    }

    @Test
    func `with no connection and nothing saved the updates say they cannot be reached, as before`() async {
        serve()
        server.cutConnection()
        let model = ClientUpdatesModel(service: service, timeZone: { newYork })

        await model.load()

        #expect(model.savedCopy == nil)
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }
}

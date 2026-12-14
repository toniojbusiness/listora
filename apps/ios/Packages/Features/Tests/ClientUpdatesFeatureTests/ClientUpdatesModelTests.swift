import APIClient
import Core
import Foundation
import Testing
@testable import ClientUpdatesFeature

@MainActor
struct ClientUpdatesModelTests {
    @Test
    func `it reads every client's update in the seller's time zone, the due ones apart`() async {
        let service = FakeClientUpdatesService()
        let model = ClientUpdatesModel(service: service, timeZone: { newYork })
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.list?.clients.map(\.client.id) == ["client-jane", "client-sam"])
        #expect(model.due.map(\.client.id) == ["client-jane"])
        #expect(service.calls == [.updates(timeZone: newYork)])
    }

    @Test
    func `signed out it asks for nothing, and forgets what it read`() async {
        let service = FakeClientUpdatesService()
        let session = Session()
        let model = ClientUpdatesModel(service: service, timeZone: { newYork }, isSignedIn: { session.isSignedIn })
        await model.load()
        #expect(model.list != nil)

        session.isSignedIn = false
        await model.load()
        #expect(model.phase == .signedOut)
        #expect(model.list == nil)
        #expect(service.calls.count == 1)
    }

    @Test
    func `a failed read keeps the list it had and says why`() async {
        let service = FakeClientUpdatesService()
        let model = ClientUpdatesModel(service: service, timeZone: { newYork })
        await model.load()
        service.fail("updates", with: failure("The server is resting."))
        await model.load()
        #expect(model.phase == .failed(message: "The server is resting."))
        #expect(model.list?.dueCount == 1)
    }

    @Test
    func `forgetting leaves nothing for the next person`() async {
        let model = ClientUpdatesModel(service: FakeClientUpdatesService(), timeZone: { newYork })
        await model.load()
        model.forget()
        #expect(model.list == nil)
        #expect(model.due.isEmpty)
        #expect(model.phase == .loading)
    }
}

@MainActor
struct ClientUpdatesEnvironmentTests {
    private func environment(_ service: FakeClientUpdatesService) -> ClientUpdatesEnvironment {
        ClientUpdatesEnvironment(service: service, device: FakeUpdateDevice(), timeZone: { newYork })
    }

    @Test
    func `the Settings row says how many clients are due, and asks for attention then`() async {
        let service = FakeClientUpdatesService()
        let environment = environment(service)
        #expect(environment.summary == nil)

        await environment.refresh()
        #expect(environment.summary == ClientUpdatesSummary(text: "1 client is due an update", needsAttention: true))

        service.list = ClientUpdatesList(
            clients: [summary(jane, due: dueToday), summary(sam, due: dueToday)], dueCount: 2,
        )
        await environment.refresh()
        #expect(environment.summary == ClientUpdatesSummary(text: "2 clients are due an update", needsAttention: true))

        service.list = ClientUpdatesList(clients: [summary(jane, due: nextWeek)], dueCount: 0)
        await environment.refresh()
        #expect(environment.summary == ClientUpdatesSummary(text: "No update is due", needsAttention: false))
    }

    @Test
    func `the Settings row keeps its own words with no client, and after sign-out`() async {
        let service = FakeClientUpdatesService(list: ClientUpdatesList(clients: [], dueCount: 0))
        let environment = environment(service)
        await environment.refresh()
        #expect(environment.summary == nil)

        service.list = ClientUpdatesList(clients: [summary(jane, due: dueToday)], dueCount: 1)
        await environment.refresh()
        #expect(environment.summary != nil)
        environment.signedOut()
        #expect(environment.summary == nil)
    }

    @Test
    func `a client's page and Everyone get a section; the seller's own items and To sort do not`() {
        let environment = environment(FakeClientUpdatesService())
        #expect(environment.clientSection(for: .client(jane)) != nil)
        #expect(environment.clientSection(for: .everyone) != nil)
        #expect(environment.clientSection(for: .own) == nil)
        #expect(environment.clientSection(for: .unsorted) == nil)
    }

    @Test
    func `an update sent on a client's screen is read into the list again`() async {
        let service = FakeClientUpdatesService()
        let environment = environment(service)
        await environment.refresh()
        let model = environment.makeUpdateModel(client: jane)
        await model.load()
        await model.markSent()
        // The list is read again on its own task; give it its turn.
        for _ in 0 ..< 50 where service.calls.count(where: { $0 == .updates(timeZone: newYork) }) < 2 {
            await Task.yield()
        }
        #expect(service.calls.count(where: { $0 == .updates(timeZone: newYork) }) == 2)
    }
}

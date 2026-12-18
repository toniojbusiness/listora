import APIClient
import Core
import Testing
@testable import ClientsFeature

/// The clients as the sidebar and every clients screen read them: the side list's rows, what
/// shows before the clients were read, a failed read, a change that overtakes a read, and
/// sign-out.
@MainActor
struct ClientDirectoryModelTests {
    private let service = FakeClientsService()

    @Test
    func `the side list is Everyone, each client by number, My own, and To sort while anything waits`() async {
        service.seedClient("Jane Roe", letters: "JR")
        service.seedClient("Sam Poe", letters: "SP", color: "teal")
        service.seedItem("Denim jacket")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()
        #expect(model.phase == .loaded)
        #expect(model.entries.map(\.title) == ["Everyone", "Client 1", "Client 2", "My own", "To sort"])
        // The name shows on the client's own page, not in the list.
        #expect(model.entries[1].heading == "Client 1 - Jane Roe - JR")
        #expect(model.unsortedItemCount == 1)
    }

    @Test
    func `a client's items read as two numbers, for sale and sold, in the server's words`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let sam = service.seedClient("Sam Poe", letters: "SP", color: "teal")
        service.seedItem("Denim jacket", owner: .client(jane.id))
        service.seedItem("Dotted dress", owner: .client(jane.id), status: "listed")
        service.seedItem("Striped top", owner: .client(jane.id), status: "sold")
        service.seedItem("Corduroy cap", owner: .client(jane.id), status: "shipped")
        service.seedItem("Linen shirt", owner: .client(jane.id), status: "archived")
        service.seedItem("Green sweatshirt", owner: .own)
        service.seedItem("Wool scarf")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()

        // Not "5 items": what is left to sell, and what sold. The hidden one is in neither.
        #expect(model.itemsText(in: .client(jane.reference)) == "2 for sale, 2 sold")
        #expect(model.itemsText(in: .client(sam.reference)) == "0 for sale, 0 sold")
        // Every item still counts where the count is used.
        #expect(model.itemCount(in: .client(jane.reference)) == 5)
        // The other pages count their items, as before.
        #expect(model.itemsText(in: .own) == "1 item")
        #expect(model.itemsText(in: .unsorted) == "1 item")
        #expect(model.itemsText(in: .everyone) == "6 items")
    }

    @Test
    func `the groups of Everyone say each client's two numbers, and count the seller's own`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Denim jacket", owner: .client(jane.id))
        service.seedItem("Striped top", owner: .client(jane.id), status: "sold")
        service.seedItem("Green sweatshirt", owner: .own)
        service.seedItem("Blue sweatshirt", owner: .own)
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        let everyone = EveryoneModel(directory: directory, service: service)
        await everyone.load()

        #expect(everyone.groups.map { everyone.itemsText(of: $0) } == ["1 for sale, 1 sold", "2 items"])
    }

    @Test
    func `clients read without the two numbers say how many items they have, as before`() async {
        service.sendsItemsNote = false
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Denim jacket", owner: .client(jane.id))
        service.seedItem("Striped top", owner: .client(jane.id), status: "sold")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()

        #expect(model.itemsText(in: .client(jane.reference)) == "2 items")
    }

    @Test
    func `the To sort row leaves the list once nothing waits there`() async {
        let client = service.seedClient("Jane Roe", letters: "JR")
        let item = service.seedItem("Denim jacket")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()
        #expect(model.entries.contains(.unsorted))
        _ = try? await service.move(itemIDs: [item.id], to: .client(client.id), assignCodes: true, idempotencyKey: "k")
        await model.itemsChanged()
        #expect(!model.entries.contains(.unsorted))
        #expect(model.itemsRevision == 1)
        #expect(model.itemCount(in: .client(client.reference)) == 1)
        #expect(model.client(id: client.id)?.nextCode == "JR002")
    }

    @Test
    func `the To sort row stays while its page is open, even once nothing waits`() async {
        let client = service.seedClient("Jane Roe", letters: "JR")
        let item = service.seedItem("Denim jacket")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()
        // The seller is on the To sort page and moves the last item: the page must not vanish.
        model.isSorting = true
        _ = try? await service.move(itemIDs: [item.id], to: .client(client.id), assignCodes: false, idempotencyKey: "k")
        await model.itemsChanged()
        #expect(model.unsortedItemCount == 0)
        #expect(model.entries.last == .unsorted)
        // They leave the page: the row goes.
        model.isSorting = false
        #expect(!model.entries.contains(.unsorted))
    }

    @Test
    func `nothing is listed until the clients were read, and an account with none lists Everyone and My own`() async {
        let model = ClientDirectoryModel(service: service)
        #expect(model.entries.isEmpty)
        await model.refresh()
        #expect(model.entries.map(\.title) == ["Everyone", "My own"])
    }

    @Test
    func `a read that fails says why, and keeps the clients already read`() async {
        service.directoryFailure = FakeClientsService.offline
        let model = ClientDirectoryModel(service: service)
        await model.refresh()
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
        #expect(model.entries.isEmpty)

        service.directoryFailure = nil
        service.seedClient("Jane Roe", letters: "JR")
        await model.refresh()
        #expect(model.entries.count == 3)

        service.directoryFailure = FakeClientsService.offline
        await model.refresh()
        #expect(model.entries.count == 3)
        #expect(model.clients.map(\.name) == ["Jane Roe"])
    }

    @Test
    func `signed out it asks the server for nothing`() async {
        let model = ClientDirectoryModel(service: service) { false }
        await model.refresh()
        #expect(service.directoryCalls == 0)
        #expect(model.phase == .idle)
    }

    @Test
    func `signing out forgets the clients, and an answer still on its way is dropped`() async {
        service.seedClient("Jane Roe", letters: "JR")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()
        #expect(!model.entries.isEmpty)

        service.duringDirectory = { await MainActor.run { model.signedOut() } }
        await model.refresh()
        #expect(model.entries.isEmpty)
        #expect(model.clients.isEmpty)
        #expect(!model.hasLoaded)
        #expect(model.phase == .idle)
    }

    @Test
    func `a change made while a read is on its way is read again`() async {
        let client = service.seedClient("Jane Roe", letters: "JR")
        let item = service.seedItem("Denim jacket")
        let model = ClientDirectoryModel(service: service)
        // The first read has left when the move lands and the change is announced, inside that
        // read so that the fake takes one call at a time: the change must not settle for the
        // first read's answer, which is from before the move.
        let announced = Announced()
        service.duringDirectory = { [service] in
            service.duringDirectory = nil
            _ = try? await service.move(
                itemIDs: [item.id],
                to: .client(client.id),
                assignCodes: true,
                idempotencyKey: "k",
            )
            await MainActor.run { announced.change = Task { await model.itemsChanged() } }
        }
        await model.refresh()
        await announced.change?.value
        #expect(service.directoryCalls == 2)
        #expect(model.unsortedItemCount == 0)
        #expect(model.client(id: client.id)?.itemCount == 1)
    }

    @Test
    func `a saved client shows at once in number order, and a deleted one leaves`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let model = ClientDirectoryModel(service: service)
        await model.refresh()
        let sam = Client(
            id: "client-9",
            number: 3,
            name: "Sam Poe",
            codeLetters: "SP",
            colorName: "teal",
            nextCode: "SP001",
        )
        model.saved(sam)
        model.saved(Client(
            id: jane.id,
            number: 1,
            name: "Jane Roe",
            codeLetters: "JRO",
            colorName: "lime",
            nextCode: "JRO001",
        ))
        #expect(model.clients.map(\.codeLetters) == ["JRO", "SP"])
        model.deleted(clientID: jane.id)
        #expect(model.entries.map(\.title) == ["Everyone", "Client 3", "My own"])
    }
}

/// The change a test announced from inside a read, for the test to wait out.
@MainActor
private final class Announced {
    var change: Task<Void, Never>?
}

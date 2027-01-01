import APIClient
import Core
import Testing
@testable import ClientsFeature

/// A scope's items read whole and lined up, and Everyone's groups: each client by number, then
/// the seller's own.
@MainActor
struct ClientItemsModelTests {
    private let service = FakeClientsService()

    @Test
    func `a client's items are read page after page in code order, the ones without a code brought first`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        for number in 1 ... 5 {
            service.seedItem("Item \(number)", owner: .client(jane.id))
        }
        service.seedItem("Waits for its code", owner: .client(jane.id), coded: false)
        service.pageSize = 2
        let model = ClientItemsModel(filter: .client(jane.id), service: service)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(service.itemsCalls == 3)
        #expect(model.items.map(\.code) == [nil, "JR001", "JR002", "JR003", "JR004", "JR005"])
        #expect(model.itemsNeedingCode.map(\.title) == ["Waits for its code"])
        #expect(!model.isCutShort)
    }

    @Test
    func `codes line up by their number, not their spelling`() {
        let jane = ClientReference(id: "c", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "lime")
        let codes = ["JR1000", "JR999", "JR010", "JR002"]
        let items = codes.enumerated().map { index, code in
            ClientItem(id: "\(index)", ownership: .client, client: jane, code: code)
        }
        #expect(ClientItemsModel.linedUp(items, filter: .client("c")).map(\.code) == [
            "JR002",
            "JR010",
            "JR999",
            "JR1000",
        ])
    }

    @Test
    func `the seller's own and the unsorted items keep the server's order, newest first`() async {
        service.seedItem("Older")
        service.seedItem("Newer")
        service.seedItem("Mine", owner: .own)
        let unsorted = ClientItemsModel(filter: .unsorted, service: service)
        await unsorted.load()
        #expect(unsorted.items.map(\.title) == ["Newer", "Older"])
        let own = ClientItemsModel(filter: .own, service: service)
        await own.load()
        #expect(own.items.map(\.title) == ["Mine"])
    }

    @Test
    func `a list longer than the most it reads stops there and says so`() async {
        for number in 0 ... ClientItemsModel.maxItems {
            service.seedItem("Item \(number)")
        }
        let model = ClientItemsModel(filter: .unsorted, service: service)
        await model.load()
        #expect(model.items.count == ClientItemsModel.maxItems)
        #expect(model.isCutShort)
        #expect(service.itemsCalls == ClientItemsModel.maxItems / ClientsLimits.pageSize)
    }

    @Test
    func `a list that cannot be read says why, and keeps what it had`() async {
        service.seedItem("Denim jacket")
        let model = ClientItemsModel(filter: .unsorted, service: service)
        service.itemsFailure = FakeClientsService.offline
        await model.load()
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
        service.itemsFailure = nil
        await model.load()
        #expect(model.items.count == 1)
        service.itemsFailure = FakeClientsService.offline
        await model.load()
        #expect(model.items.count == 1)
    }

    @Test
    func `a read cut off because its screen went away is not a failure`() async {
        service.seedItem("Denim jacket")
        let model = ClientItemsModel(filter: .unsorted, service: service)
        // What a cancelled request looks like to the model: it fails.
        service.itemsFailure = FakeClientsService.offline
        let cutOff = Task { await model.load() }
        cutOff.cancel()
        await cutOff.value
        #expect(model.phase == .idle)
        service.itemsFailure = nil
        await model.load()
        #expect(model.items.count == 1)
    }

    @Test
    func `items the server just answered show at once, and the ones that left the list leave it`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let first = service.seedItem("Denim jacket")
        let second = service.seedItem("Wool coat")
        let model = ClientItemsModel(filter: .unsorted, service: service)
        await model.load()
        let moved = try await service.move(
            itemIDs: [first.id], to: .client(jane.id), assignCodes: true, idempotencyKey: "k",
        )
        model.replace(moved)
        #expect(model.items.map(\.id) == [second.id])
    }

    @Test
    func `the Everyone view lines up each client by number, then the seller's own`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let sam = service.seedClient("Sam Poe", letters: "SP", color: "teal")
        service.seedItem("Sam's coat", owner: .client(sam.id))
        service.seedItem("Jane's jacket", owner: .client(jane.id))
        service.seedItem("Jane's bag", owner: .client(jane.id))
        service.seedItem("Mine", owner: .own)
        service.seedItem("Not sorted yet")
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        let model = EveryoneModel(directory: directory, service: service)
        await model.load()
        #expect(model.groups.map(\.scope.title) == ["Client 1", "Client 2", "My own"])
        #expect(model.groups.map { $0.items.map(\.code) } == [["JR001", "JR002"], ["SP001"], [nil]])
        #expect(model.groups[0].items.first?
            .spokenSummary == "Client 1, Jane Roe, JR001, Jane's jacket, $12.00, Ready to list")
        // The unsorted item is no one's yet: it waits under To sort, not here.
        #expect(model.itemCount == 4)
    }

    @Test
    func `the Everyone view keeps the server's order in each client's group: what sold stays under what is for sale`(
    ) async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let sam = service.seedClient("Sam Poe", letters: "SP", color: "teal")
        service.seedItem("Jane's jacket", owner: .client(jane.id), status: "sold")
        service.seedItem("Jane's scarf", owner: .client(jane.id), coded: false)
        service.seedItem("Jane's bag", owner: .client(jane.id))
        service.seedItem("Sam's coat", owner: .client(sam.id))
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        let everyone = EveryoneModel(directory: directory, service: service)
        await everyone.load()
        // The sold jacket has the lowest code, JR001, and still comes last in its group: the
        // group is cut from the server's list as it is, not lined up by code again.
        #expect(everyone.groups.map { $0.items.map(\.title) } == [
            ["Jane's bag", "Jane's scarf", "Jane's jacket"],
            ["Sam's coat"],
            [],
        ])
        #expect(everyone.groups[0].items.map(\.id) == everyone.clientItems.items.filter { $0.client?.id == jane.id }
            .map(\.id))
        // Check codes still lines one client's codes up, sold or not, the one without a code first.
        let codes = ClientItemsModel(filter: .client(jane.id), service: service)
        await codes.load()
        #expect(codes.items.map(\.title) == ["Jane's scarf", "Jane's jacket", "Jane's bag"])
    }

    @Test
    func `the Everyone view is two lists the server sorts, however many clients there are`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let sam = service.seedClient("Sam Poe", letters: "SP")
        service.seedClient("Ann Lee", letters: "AL")
        // Added in no order: the server lines them up by client number, then by code.
        service.seedItem("Sam's first", owner: .client(sam.id))
        service.seedItem("Jane's first", owner: .client(jane.id))
        service.seedItem("Sam's uncoded", owner: .client(sam.id), coded: false)
        service.seedItem("Sam's second", owner: .client(sam.id))
        service.seedItem("Jane's second", owner: .client(jane.id))
        service.pageSize = 2
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        let model = EveryoneModel(directory: directory, service: service)
        await model.load()
        #expect(Set(service.itemsFilters) == [.clients, .own])
        #expect(service.itemsCalls == 4, "three pages of the clients' items and one of the seller's own")
        #expect(model.clientItems.items.map(\.title) == [
            "Jane's first", "Jane's second", "Sam's first", "Sam's second", "Sam's uncoded",
        ])
        // A client with no items yet has a group all the same; each group is the server's list
        // cut where the client changes, in the server's order.
        #expect(model.groups.map(\.scope.title) == ["Client 1", "Client 2", "Client 3", "My own"])
        #expect(model.groups.map { $0.items.map(\.code) } == [["JR001", "JR002"], ["SP001", "SP002", nil], [], []])
        #expect(model.groups.allSatisfy { $0.phase == .loaded })
        #expect(model.failure == nil)
        #expect(!model.isCutShort)
    }

    @Test
    func `the Everyone view says once why it could not be read, and reads again when asked`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Jane's jacket", owner: .client(jane.id))
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        let model = EveryoneModel(directory: directory, service: service)
        service.itemsFailure = FakeClientsService.offline
        await model.load()
        #expect(model.failure == "Can't reach Listora. Check that you are online.")
        #expect(model.groups.map(\.items.count) == [0, 0])
        service.itemsFailure = nil
        await model.load()
        #expect(model.failure == nil)
        #expect(model.groups.map(\.items.count) == [1, 0])
    }

    @Test
    func `a client whose items came before the clients were read has a group, by number`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Jane's jacket", owner: .client(jane.id))
        // The clients were never read: the group is named from what its items carry.
        let model = EveryoneModel(directory: ClientDirectoryModel(service: service), service: service)
        await model.load()
        #expect(model.groups.map(\.scope.title) == ["Client 1", "My own"])
        #expect(model.groups.first?.scope.client?.name == "Jane Roe")
    }

    @Test
    func `the Everyone view follows the clients: a new one gets a group, an edited one keeps theirs`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Jane's jacket", owner: .client(jane.id))
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        let model = EveryoneModel(directory: directory, service: service)
        await model.load()

        service.seedClient("Sam Poe", letters: "SP")
        directory.saved(Client(
            id: jane.id,
            number: 1,
            name: "Jane Roe-Lee",
            codeLetters: "JR",
            colorName: "lime",
            nextCode: "JR002",
        ))
        // No read of the items in between: the groups follow the clients as they are.
        #expect(model.groups.first?.scope.client?.name == "Jane Roe-Lee")
        #expect(model.groups.first?.items.map(\.code) == ["JR001"])
        await directory.refresh()
        #expect(model.groups.map(\.scope.title) == ["Client 1", "Client 2", "My own"])
    }

    @Test
    func `an item names itself by its title, its code beside it, and never by a system code`() {
        let jane = ClientReference(id: "c", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "lime")
        // The code is the item's tag on every card and row here, so it is not its name as well.
        let untitled = ClientItem(id: "1", ownership: .client, client: jane, code: "JR044")
        #expect(untitled.displayTitle == "Untitled item")
        #expect(untitled.spokenSummary == "Client 1, Jane Roe, JR044, Untitled item, No price, Ready to list")
        #expect(ClientItem(id: "1").displayTitle == "Untitled item")
        let waiting = ClientItem(id: "1", title: "Coat", ownership: .client, client: jane)
        #expect(waiting.needsCode)
        #expect(waiting.spokenSummary == "Client 1, Jane Roe, No code yet, Coat, No price, Ready to list")
        #expect(ClientItem(id: "1", status: "shipped").isSold)
        #expect(ClientItem(id: "1", status: "something_new").statusLabel == "something_new")
    }
}

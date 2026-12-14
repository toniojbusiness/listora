import APIClient
import Core
import Testing
@testable import ClientsFeature

/// Sorting: ticking items in a list, and moving them to a client or to the seller's own, with
/// the client's next codes or waiting for the codes the seller wrote down.
@MainActor
struct ItemMoveModelTests {
    private let service = FakeClientsService()

    private func directory() async -> ClientDirectoryModel {
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        return directory
    }

    @Test
    func `the ticked items are moved in the list's order, whatever order they were ticked in`() {
        let items = (1 ... 4).map { ClientItem(id: "item-\($0)") }
        var selection = ItemSelection()
        selection.toggle(items[2])
        selection.toggle(items[0])
        selection.toggle(items[3])
        selection.toggle(items[3])
        #expect(selection.count == 2)
        #expect(selection.contains(items[0]))
        #expect(selection.chosen(from: items).map(\.id) == ["item-1", "item-3"])
        selection.selectAll(items)
        #expect(selection.count == 4)
        selection.keep(only: Array(items.prefix(1)))
        #expect(selection.chosen(from: items).map(\.id) == ["item-1"])
        selection.clear()
        #expect(selection.isEmpty)
    }

    @Test
    func `items moved to a client take the client's next codes in order, and leave To sort`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Already Jane's", owner: .client(jane.id))
        let coat = service.seedItem("Wool coat")
        let jacket = service.seedItem("Denim jacket")
        let directory = await directory()
        #expect(directory.unsortedItemCount == 2)

        let model = ItemMoveModel(items: [coat, jacket], directory: directory, service: service)
        #expect(!model.canMove)
        model.destination = .client(jane.id)
        #expect(model.nextCodesText == "JR002 to JR003")
        let outcome = try #require(await model.move())
        #expect(outcome.moved.map(\.code) == ["JR002", "JR003"])
        #expect(outcome.moved.map(\.client?.number) == [1, 1])
        #expect(outcome.summary == "2 items moved to Client 1")
        #expect(outcome.itemsNeedingCode.isEmpty)
        #expect(outcome.client?.nextCode == "JR004")
        #expect(service.moves.first?.assignCodes == true)
        // The clients were read again: nothing waits, so To sort leaves the side list.
        #expect(directory.unsortedItemCount == 0)
        #expect(!directory.entries.contains(.unsorted))
        #expect(directory.itemsRevision == 1)
    }

    @Test
    func `items moved without codes wait for the codes the seller wrote down`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat")
        let model = await ItemMoveModel(items: [coat], directory: directory(), service: service)
        model.destination = .client(jane.id)
        model.givesNextCodes = false
        #expect(model.nextCodesText == "JR001")
        let outcome = try #require(await model.move())
        #expect(outcome.moved.map(\.code) == [nil])
        #expect(outcome.itemsNeedingCode.map(\.id) == [coat.id])
        #expect(outcome.summary == "1 item moved to Client 1")
        #expect(service.moves.first?.assignCodes == false)
    }

    @Test
    func `items moved to My own have no code`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat", owner: .client(jane.id))
        let directory = await directory()
        let model = ItemMoveModel(items: [coat], directory: directory, service: service)
        // One item already Jane's is not offered Jane again.
        #expect(model.clients.isEmpty)
        #expect(model.offersOwn)
        model.destination = .own
        #expect(model.nextCodesText == nil)
        let outcome = try #require(await model.move())
        #expect(outcome.moved.first?.ownership == .own)
        #expect(outcome.moved.first?.code == nil)
        #expect(outcome.summary == "1 item moved to My own")
        #expect(outcome.client == nil)
        #expect(directory.ownItemCount == 1)
    }

    @Test
    func `more items than one move may name go a batch at a time, in order`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let items = (1 ... 250).map { service.seedItem("Item \($0)") }
        let model = await ItemMoveModel(items: items, directory: directory(), service: service)
        model.destination = .client(jane.id)
        #expect(model.nextCodesText == "JR001 to JR250")
        let outcome = try #require(await model.move())
        #expect(service.moves.map(\.ids.count) == [200, 50])
        #expect(outcome.moved.count == 250)
        #expect(outcome.moved.first?.code == "JR001")
        #expect(outcome.moved.last?.code == "JR250")
    }

    @Test
    func `a batch that fails stops the move, and Move tries only the rest`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let items = (1 ... 250).map { service.seedItem("Item \($0)") }
        let directory = await directory()
        let model = ItemMoveModel(items: items, directory: directory, service: service)
        model.destination = .client(jane.id)
        service.moveFailure = (2, FakeClientsService.offline)
        #expect(await model.move() == nil)
        #expect(model.failure == "200 moved, 50 still to go. Can't reach Listora. Check your connection.")
        #expect(model.items.count == 50)
        #expect(directory.unsortedItemCount == 50)

        service.moveFailure = nil
        let outcome = try #require(await model.move())
        #expect(service.moves.map(\.ids.count) == [200, 50, 50])
        #expect(outcome.moved.count == 250)
        #expect(model.failure == nil)
        #expect(directory.unsortedItemCount == 0)
    }

    @Test
    func `a move that fails outright changes nothing and says why`() async {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat")
        let directory = await directory()
        let model = ItemMoveModel(items: [coat], directory: directory, service: service)
        model.destination = .client(jane.id)
        service.moveFailure = (1, FakeClientsService.offline)
        #expect(await model.move() == nil)
        #expect(model.failure == "Can't reach Listora. Check your connection.")
        #expect(model.items.count == 1)
        #expect(directory.itemsRevision == 0)
    }
}

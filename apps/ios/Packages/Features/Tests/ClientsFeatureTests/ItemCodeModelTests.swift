import APIClient
import Core
import Testing
@testable import ClientsFeature

/// An item's code: the client's next one, or one typed by hand, read the one way, in the
/// client's letters, with the warning when another item has it.
@MainActor
struct ItemCodeModelTests {
    private let service = FakeClientsService()

    private func directory() async -> ClientDirectoryModel {
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        return directory
    }

    private func model(_ item: ClientItem, _ directory: ClientDirectoryModel) throws -> ItemCodeModel {
        let client = try #require(item.client.flatMap { directory.client(id: $0.id) })
        return ItemCodeModel(item: item, client: client, directory: directory, service: service)
    }

    @Test
    func `an item without a code takes its client's next one`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Has JR001", owner: .client(jane.id))
        let coat = service.seedItem("Wool coat", owner: .client(jane.id), coded: false)
        let directory = await directory()
        let model = try model(coat, directory)
        #expect(model.text.isEmpty)
        #expect(model.error == nil)
        #expect(!model.canSave)
        #expect(model.canTakeNext)
        #expect(model.client.nextCode == "JR002")
        #expect(await model.takeNext())
        #expect(model.item.code == "JR002")
        #expect(model.text == "JR002")
        #expect(!model.canTakeNext)
        #expect(directory.client(id: jane.id)?.nextCode == "JR003")
        #expect(directory.itemsRevision == 1)
    }

    @Test
    func `a typed code is saved the one way, and the client's next code follows it`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat", owner: .client(jane.id), coded: false)
        let directory = await directory()
        let model = try model(coat, directory)
        model.text = "jr 44"
        #expect(model.hint == "Saves as JR044.")
        #expect(model.error == nil)
        #expect(model.canSave)
        #expect(await model.save())
        #expect(service.codesSet.last?.code == "JR044")
        #expect(model.item.code == "JR044")
        #expect(model.text == "JR044")
        #expect(model.hint == nil)
        #expect(!model.canSave)
        #expect(model.client.nextCode == "JR045")
    }

    @Test
    func `a code another item has is refused with a warning, until another is typed`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Has JR001", owner: .client(jane.id))
        let coat = service.seedItem("Wool coat", owner: .client(jane.id), coded: false)
        let model = try await model(coat, directory())
        model.text = "JR001"
        #expect(await !(model.save()))
        #expect(model.clash == "Another item already has the code JR001. Type a different one, or take the next code.")
        #expect(model.error == nil)
        #expect(model.item.code == nil)
        // She types the one she meant: the warning is about the old text and goes.
        model.text = "JR010"
        #expect(model.clash == nil)
        #expect(model.error == nil)
        #expect(await model.save())
        #expect(model.item.code == "JR010")
    }

    @Test
    func `a code in another client's letters, or that is no code, is said under the field`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat", owner: .client(jane.id))
        let model = try await model(coat, directory())
        #expect(model.text == "JR001")
        // The code it has is not a change to save.
        #expect(!model.canSave)
        model.text = "SP001"
        #expect(model.error == "This client's codes start with JR, such as JR044.")
        #expect(!model.canSave)
        #expect(await !(model.save()))
        model.text = "JR"
        #expect(model.error == "Type letters and a number, such as JR044.")
        #expect(service.codesSet.isEmpty)
        // An item that has a code keeps it: the next one is not offered.
        #expect(!model.canTakeNext)
    }

    @Test
    func `a code that cannot be saved just now says why and keeps the typing`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat", owner: .client(jane.id), coded: false)
        let model = try await model(coat, directory())
        model.text = "JR007"
        service.codeFailure = FakeClientsService.offline
        #expect(await !(model.save()))
        #expect(model.error == "Can't reach Listora. Check that you are online.")
        #expect(model.clash == nil)
        #expect(model.text == "JR007")
        service.codeFailure = nil
        #expect(await model.save())
        #expect(model.error == nil)
    }

    @Test
    func `after a move, each item takes the code typed for it and the rest take the next codes`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let items = ["Wool coat", "Denim jacket", "Linen shirt"].map { service.seedItem($0) }
        let directory = await directory()
        let move = ItemMoveModel(items: items, directory: directory, service: service)
        move.destination = .client(jane.id)
        move.givesNextCodes = false
        let outcome = try #require(await move.move())
        let client = try #require(outcome.client)

        let codes = ItemCodesModel(
            items: outcome.itemsNeedingCode,
            client: client,
            directory: directory,
            service: service,
        )
        #expect(codes.waiting.count == 3)
        // The code she wrote down for the jacket.
        codes.entries[1].text = "jr-044"
        #expect(await codes.entries[1].save())
        #expect(codes.waiting.count == 2)
        // The rest take the next codes, which follow the highest number used.
        #expect(await codes.giveNextCodes())
        #expect(codes.entries.map(\.item.code) == ["JR045", "JR044", "JR046"])
        #expect(codes.waiting.isEmpty)
        #expect(codes.client.nextCode == "JR047")
        #expect(await !(codes.giveNextCodes()))
    }

    @Test
    func `next codes that cannot be given say why, and the items keep waiting`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let coat = service.seedItem("Wool coat", owner: .client(jane.id), coded: false)
        let directory = await directory()
        let client = try #require(directory.client(id: jane.id))
        let codes = ItemCodesModel(items: [coat], client: client, directory: directory, service: service)
        service.moveFailure = (1, FakeClientsService.offline)
        #expect(await !(codes.giveNextCodes()))
        #expect(codes.failure == "Can't reach Listora. Check that you are online.")
        #expect(codes.waiting.count == 1)
    }
}

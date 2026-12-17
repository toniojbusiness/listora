import APIClient
import DesignSystem
import Testing
@testable import ClientsFeature

/// Edit client's next code: the code a client's codes go on from, which the seller sets herself
/// or leaves to follow the highest code on their items. Setting it changes no item's code.
@MainActor
struct ClientNextCodeTests {
    private let service = FakeClientsService()

    private func directory() async -> ClientDirectoryModel {
        let directory = ClientDirectoryModel(service: service)
        await directory.refresh()
        return directory
    }

    /// The client as the directory has them now.
    private func saved(_ client: Client, _ directory: ClientDirectoryModel) throws -> Client {
        try #require(directory.client(id: client.id))
    }

    private func editor(_ client: Client? = nil, _ directory: ClientDirectoryModel) -> ClientEditorModel {
        ClientEditorModel(client: client, directory: directory, service: service)
    }

    @Test
    func `the next code she types is set by itself, and no item's code changes`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let shirt = service.seedItem("Linen shirt", owner: .client(jane.id))
        let coat = service.seedItem("Wool coat", owner: .client(jane.id))
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        #expect(model.nextCode.isEmpty)
        #expect(model.nextCodeHint == "The next item takes JR003. Type a code to go on from it instead.")
        #expect(!model.hasChanges)

        // The number alone is enough: it is read in the client's letters.
        model.nextCode = " 15 "
        #expect(model.hasChanges)
        #expect(model.nextCodeHint == "The next item takes JR015, or the first code after it that is not in use. "
            + "No item's code changes.")
        // Nothing is sent before Save.
        #expect(service.nextCodesSet.isEmpty)

        #expect(await model.save())
        #expect(service.nextCodesSet.map(\.clientID) == [jane.id])
        #expect(service.nextCodesSet.map(\.code) == ["JR015"])
        // Her details were not sent again, and her items keep the codes they have.
        #expect(service.replaced.isEmpty)
        #expect(service.item(shirt.id)?.code == "JR001")
        #expect(service.item(coat.id)?.code == "JR002")
        let after = try saved(jane, directory)
        #expect(after.nextCode == "JR015")
        #expect(after.nextCodeSet == "JR015")
    }

    @Test
    func `clearing the next code she set lets it follow their items again`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Linen shirt", owner: .client(jane.id))
        _ = try await service.setNextCode(clientID: jane.id, to: "JR015")
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        #expect(model.nextCode == "JR015")
        #expect(model.nextCodeHint
            == "The next item takes JR015. Clear this to follow the highest code on their items again.")
        #expect(!model.hasChanges)

        model.nextCode = ""
        #expect(model.nextCodeHint == "The next code will follow the highest code on their items again. "
            + "Type a code to go on from it instead.")
        #expect(await model.save())
        #expect(service.nextCodesSet.last?.code == nil)
        let after = try saved(jane, directory)
        #expect(after.nextCodeSet == nil)
        #expect(after.nextCode == "JR002")
    }

    @Test
    func `a next code in other letters, or that is no code, is not sent and says what fits`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        model.nextCode = "SP015"
        #expect(await model.save() == false)
        #expect(model.nextCodeError == "This client's codes start with JR, such as JR044.")
        model.nextCode = "soon"
        #expect(await model.save() == false)
        #expect(model.nextCodeError == "Type letters and a number, such as JR044.")
        #expect(service.nextCodesSet.isEmpty)
        #expect(service.replaced.isEmpty)
    }

    @Test
    func `details and the next code changed together are both saved, and a new client has no next code field`(
    ) async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        model.name = "Jane R. Roe"
        model.nextCode = "jr-40"
        #expect(await model.save())
        #expect(service.replaced.map(\.name) == ["Jane R. Roe"])
        #expect(service.nextCodesSet.map(\.code) == ["JR040"])
        let after = try saved(jane, directory)
        #expect(after.name == "Jane R. Roe")
        #expect(after.nextCode == "JR040")

        let adding = editor(nil, directory)
        #expect(adding.nextCodeHint == nil)
        #expect(adding.nextCodeError == nil)
    }

    @Test
    func `a next code the server refuses says why, and the field keeps what she typed`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        model.nextCode = "15"
        service.nextCodeFailure = FakeClientsService.failure(422, "validation_failed", "Type a code such as JR044.")
        #expect(await model.save() == false)
        #expect(model.failure == "Type a code such as JR044.")
        #expect(model.nextCode == "15")
        #expect(try saved(jane, directory).nextCodeSet == nil)
    }
}

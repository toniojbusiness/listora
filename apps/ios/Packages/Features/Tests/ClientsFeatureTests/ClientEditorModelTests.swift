import APIClient
import DesignSystem
import Testing
@testable import ClientsFeature

/// Adding and editing a client: letters suggested from the name until the seller types their
/// own, the warning when another client has the letters, a color picked and changed, details
/// stored one way, and deleting only a client with no items.
@MainActor
struct ClientEditorModelTests {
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
    func `a new client's letters are suggested from the name`() async {
        let model = await editor(nil, directory())
        model.name = "Jane Roe"
        await model.suggestLetters()
        #expect(model.letters == "JR")
        #expect(model.lettersClash == nil)
        #expect(model.lettersHint == "Codes will read JR001, JR002, and so on.")
    }

    @Test
    func `initials another client has are suggested with one more letter`() async {
        service.seedClient("Jane Roe", letters: "JR")
        let model = await editor(nil, directory())
        model.name = "June Rowe"
        await model.suggestLetters()
        #expect(model.letters == "JRO")
        #expect(model.lettersHint == "Another client has JR, so JRO is suggested. Codes will read JRO001.")
        #expect(await model.save())
        #expect(service.clients.map(\.codeLetters) == ["JR", "JRO"])
    }

    @Test
    func `letters the seller typed are kept when the name changes`() async {
        let model = await editor(nil, directory())
        model.name = "Jane Roe"
        model.typeLetters("jx9!")
        #expect(model.letters == "JX")
        await model.suggestLetters()
        #expect(model.letters == "JX")
        #expect(service.suggestionsAsked.isEmpty)
    }

    @Test
    func `a suggestion for a name the seller has moved on from is dropped`() async {
        let model = await editor(nil, directory())
        model.name = "Jane Roe"
        // She keeps typing while the answer for "Jane Roe" is on its way.
        service.duringSuggestion = { await MainActor.run { model.name = "Jane Roe-Lee" } }
        await model.suggestLetters()
        #expect(model.letters.isEmpty)
        service.duringSuggestion = nil
        await model.suggestLetters()
        #expect(service.suggestionsAsked == ["Jane Roe", "Jane Roe-Lee"])
        #expect(model.letters == "JR")
    }

    @Test
    func `letters another client has are warned about as they are typed, and cannot be saved`() async {
        service.seedClient("Jane Roe", letters: "JR")
        let model = await editor(nil, directory())
        model.name = "Jo Ray"
        model.typeLetters("jr")
        #expect(model.lettersClash == "Client 1 already has the letters JR. Add a letter to tell them apart.")
        // The letters themselves read right: the clash is a warning of its own.
        #expect(model.lettersError == nil)
        #expect(await !(model.save()))
        #expect(service.createKeys.isEmpty)

        // She adds a letter to tell the two apart.
        model.typeLetters("jra")
        #expect(model.lettersClash == nil)
        #expect(await model.save())
        #expect(service.clients.map(\.codeLetters) == ["JR", "JRA"])
    }

    @Test
    func `letters the server says are taken show as the clash, until they are changed`() async {
        let directory = await directory()
        // Added on another device after this one read the clients.
        service.seedClient("Jane Roe", letters: "JR")
        let model = editor(nil, directory)
        model.name = "Jo Ray"
        model.typeLetters("JR")
        #expect(model.lettersClash == nil)
        #expect(await !(model.save()))
        #expect(model.lettersClash == "Client 1 already has the letters JR. Add a letter to tell them apart.")
        #expect(model.failure == nil)
        model.typeLetters("JRA")
        #expect(model.lettersClash == nil)
    }

    @Test
    func `what is wrong shows under its field once Save is tried`() async {
        let model = await editor(nil, directory())
        model.email = "jane"
        model.phone = "soon"
        model.payoutHandle = "@jane"
        #expect(model.nameError == nil)
        #expect(await !(model.save()))
        #expect(model.nameError == "Type the client's name.")
        #expect(model.lettersError == "Use 2 to 4 letters, such as JR.")
        #expect(model.emailError != nil)
        #expect(model.phoneError != nil)
        #expect(model.payoutError != nil)
        #expect(service.createKeys.isEmpty)
    }

    @Test
    func `a new client is saved with details stored one way, and shows in the list at once`() async throws {
        let directory = await directory()
        let model = editor(nil, directory)
        model.name = "  Jane   Roe "
        model.typeLetters("jr")
        model.color = .teal
        model.phone = " 555 010 0199 "
        model.email = " jane@example.com "
        model.updateCadence = .weekly
        model.payoutLabel = " Venmo "
        model.payoutHandle = "@jane-roe"
        #expect(await model.save())
        let saved = try #require(directory.clients.first)
        #expect(saved.name == "Jane Roe")
        #expect(saved.codeLetters == "JR")
        #expect(saved.color == .teal)
        #expect(saved.phone == "555 010 0199")
        #expect(saved.email == "jane@example.com")
        #expect(saved.updateCadence == .weekly)
        #expect(saved.payout == ClientPayout(label: "Venmo", handle: "@jane-roe"))
        #expect(directory.entries.map(\.title) == ["Everyone", "Client 1", "My own"])
    }

    @Test
    func `a new client starts with the color the fewest clients have`() async {
        #expect(await editor(nil, directory()).color == .magenta)
        service.seedClient("Jane Roe", letters: "JR", color: "magenta")
        service.seedClient("Sam Poe", letters: "SP", color: "teal")
        #expect(await editor(nil, directory()).color == .tangerine)
    }

    @Test
    func `a retry of the same new client is the same request, and changed details are a new one`() async {
        let model = await editor(nil, directory())
        model.name = "Jane Roe"
        model.typeLetters("JR")
        service.saveFailure = FakeClientsService.offline
        #expect(await !(model.save()))
        #expect(model.failure == "Can't reach Listora. Check that you are online.")
        #expect(await !(model.save()))
        model.color = .lime
        service.saveFailure = nil
        #expect(await model.save())
        #expect(service.createKeys.count == 3)
        #expect(service.createKeys[0] == service.createKeys[1])
        #expect(service.createKeys[1] != service.createKeys[2])
    }

    @Test
    func `changing a client's color saves their details as a whole`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR", color: "magenta")
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        #expect(model.title == "Client 1")
        #expect(!model.hasChanges)
        #expect(!model.canSave)
        model.color = .cobalt
        #expect(model.hasChanges)
        #expect(await model.save())
        #expect(service.replaced.first?.color == .cobalt)
        #expect(service.replaced.first?.name == "Jane Roe")
        #expect(directory.client(id: jane.id)?.color == .cobalt)
        // The side list follows: the same client, in their new color.
        #expect(directory.entries[1].client?.colorName == "cobalt")
    }

    @Test
    func `a phone cleared in the editor is cleared on the server`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let directory = await directory()
        let first = try editor(saved(jane, directory), directory)
        first.phone = "555 010 0199"
        #expect(await first.save())
        let second = try editor(saved(jane, directory), directory)
        #expect(second.phone == "555 010 0199")
        second.phone = "  "
        #expect(await second.save())
        #expect(service.replaced.last?.phone == nil)
        #expect(directory.client(id: jane.id)?.phone == nil)
    }

    @Test
    func `changing the letters of a client with items says what happens to the codes`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        service.seedItem("Denim jacket", owner: .client(jane.id))
        let directory = await directory()
        let model = try editor(saved(jane, directory), directory)
        model.typeLetters("JRO")
        #expect(model.lettersHint == "Codes already on items stay. New ones start with JRO.")
    }

    @Test
    func `only a client with no items can be deleted`() async throws {
        let jane = service.seedClient("Jane Roe", letters: "JR")
        let sam = service.seedClient("Sam Poe", letters: "SP")
        service.seedItem("Denim jacket", owner: .client(jane.id))
        let directory = await directory()

        let blocked = try editor(saved(jane, directory), directory)
        #expect(blocked.deleteBlockedReason
            == "Client 1 still has 1 item. Move them to another client or to My own first.")
        #expect(await !(blocked.delete()))

        let free = try editor(saved(sam, directory), directory)
        #expect(free.deleteBlockedReason == nil)
        #expect(await free.delete())
        #expect(directory.entries.map(\.title) == ["Everyone", "Client 1", "My own"])
        #expect(service.clients.map(\.number) == [1])
    }
}

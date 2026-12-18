import APIClient
import Testing
@testable import SettingsFeature

/// The description style: Listora's default until the seller saves their own, picking one of
/// Listora's layouts, saving trimmed text, going back to the default, and a failed save that
/// keeps the seller's typing. The layouts' words are invented.
private let defaultStyle = "Write a title line with the size and one emoji."
private let detailsStyle = "Write a title line, two sentences, then a details list. Three hashtags."
private let layouts = [
    DescriptionStyleLayout(id: "default", name: "Listora's default", summary: "Upbeat.", depop: defaultStyle),
    DescriptionStyleLayout(id: "details_list", name: "Details list", summary: "Plain.", depop: detailsStyle),
]

private func saved(_ depop: String) -> DescriptionStyle {
    DescriptionStyle(depop: depop, depopIsDefault: depop == defaultStyle, layouts: layouts)
}

@MainActor
struct DescriptionStyleModelTests {
    private final class FakeService: DescriptionStyleService, @unchecked Sendable {
        var stored = saved(defaultStyle)
        var loadFailure: APIFailure?
        var saveFailure: APIFailure?
        private(set) var saves: [String] = []

        func style() async throws(APIFailure) -> DescriptionStyle {
            if let loadFailure {
                throw loadFailure
            }
            return stored
        }

        func save(depop: String) async throws(APIFailure) -> DescriptionStyle {
            saves.append(depop)
            if let saveFailure {
                throw saveFailure
            }
            // Like the server: the default's own words are the default again.
            stored = saved(depop)
            return stored
        }
    }

    @Test
    func `the screen says her own layout is the same on Poshmark, and leaves Listora's layouts to the server`() {
        let words = DescriptionStyleModel.explained
        #expect(words.contains(
            "A layout of your own is used on Depop, Poshmark, and Vinted, so a listing reads the same on each of them.",
        ))
        // Where each of Listora's layouts is used is the server's to say, in its summary: the
        // screen does not say it of the default in words of its own.
        #expect(words.contains("Each of Listora's layouts below says where it is used."))
        #expect(!words.contains("Depop drafts only"))
        #expect(!words.contains("default"))
        // The measurements go under the size, and the shops are shops.
        #expect(words.contains("adds your measurements under the size and the item's code itself."))
        #expect(!words.contains("site"))
    }

    @Test
    func `starts the editor from Listora's default, with nothing to save`() async {
        let service = FakeService()
        let model = DescriptionStyleModel(service: service)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.style?.depopIsDefault == true)
        #expect(model.draft == defaultStyle)
        #expect(!model.hasChanges)
        #expect(!model.canSave)
    }

    @Test
    func `saves the seller's own style trimmed`() async {
        let service = FakeService()
        let model = DescriptionStyleModel(service: service)
        await model.load()
        model.draft = "  Plain and short, no emoji.\n"
        #expect(model.canSave)
        #expect(model.length == "Plain and short, no emoji.".count)
        #expect(await model.save())
        #expect(service.saves == ["Plain and short, no emoji."])
        #expect(model.style == saved("Plain and short, no emoji."))
        #expect(!model.hasChanges)
        // The seller's own words are none of Listora's layouts.
        #expect(model.chosenLayout == nil)
    }

    @Test
    func `offers Listora's layouts, the one the editor holds chosen`() async {
        let model = DescriptionStyleModel(service: FakeService())
        #expect(model.layouts.isEmpty)
        await model.load()
        #expect(model.layouts.map(\.id) == ["default", "details_list"])
        #expect(model.chosenLayout?.id == "default")
    }

    @Test
    func `picking a layout fills the editor, and Save makes it the seller's style`() async throws {
        let service = FakeService()
        let model = DescriptionStyleModel(service: service)
        await model.load()
        try model.choose(#require(model.layouts.last))
        // Nothing is saved yet: the seller reads the instructions first.
        #expect(model.draft == detailsStyle)
        #expect(model.chosenLayout?.id == "details_list")
        #expect(service.saves.isEmpty)
        #expect(model.canSave)
        #expect(await model.save())
        #expect(service.saves == [detailsStyle])
        #expect(model.style?.depopIsDefault == false)
        #expect(model.chosenLayout?.id == "details_list")
        #expect(!model.hasChanges)
    }

    @Test
    func `editing a layout's instructions makes them the seller's own words`() async throws {
        let model = DescriptionStyleModel(service: FakeService())
        await model.load()
        try model.choose(#require(model.layouts.last))
        model.draft += " No exclamation marks."
        #expect(model.chosenLayout == nil)
        // Trailing space typed after a layout's words is still that layout.
        model.draft = detailsStyle + "\n"
        #expect(model.chosenLayout?.id == "details_list")
    }

    @Test
    func `refuses to save a blank or too long style`() async {
        let model = DescriptionStyleModel(service: FakeService())
        await model.load()
        model.draft = "   "
        #expect(!model.canSave)
        model.draft = String(repeating: "x", count: DescriptionStyleModel.maxLength + 1)
        #expect(!model.canSave)
        // An emoji such as ❤️ is two characters to the server.
        model.draft = "❤️"
        #expect(model.length == 2)
        #expect(await model.save())
    }

    @Test
    func `goes back to Listora's default by picking it and saving`() async throws {
        let service = FakeService()
        service.stored = saved("My own style.")
        let model = DescriptionStyleModel(service: service)
        await model.load()
        #expect(model.chosenLayout == nil)
        try model.choose(#require(model.layouts.first))
        #expect(model.canSave)
        #expect(await model.save())
        #expect(service.saves == [defaultStyle])
        #expect(model.style?.depopIsDefault == true)
        #expect(model.draft == defaultStyle)
    }

    @Test
    func `picking a layout clears the last save's error and keeps what the server has`() async throws {
        let service = FakeService()
        service.stored = saved("My own style.")
        let model = DescriptionStyleModel(service: service)
        await model.load()
        service.saveFailure = APIFailure(
            statusCode: 500,
            code: "internal_error",
            message: "Try again.",
            retryable: true,
        )
        model.draft = "Another style."
        #expect(await !(model.save()))
        #expect(model.saveError == "Try again.")
        try model.choose(#require(model.layouts.last))
        #expect(model.saveError == nil)
        #expect(model.style?.depop == "My own style.")
    }

    @Test
    func `keeps the typing and says why when a save fails`() async {
        let service = FakeService()
        let model = DescriptionStyleModel(service: service)
        await model.load()
        service.saveFailure = APIFailure(
            statusCode: 403,
            code: "forbidden",
            message: "Only the account's owner can change the description style.",
            retryable: false,
        )
        model.draft = "Short and sweet."
        #expect(await !(model.save()))
        #expect(model.saveError == "Only the account's owner can change the description style.")
        #expect(model.draft == "Short and sweet.")
        #expect(model.style?.depopIsDefault == true)
    }

    @Test
    func `shows why the style could not load, and loads on a retry`() async {
        let service = FakeService()
        service.loadFailure = APIFailure(
            statusCode: 500,
            code: "internal_error",
            message: "Try again.",
            retryable: true,
        )
        let model = DescriptionStyleModel(service: service)
        await model.load()
        #expect(model.phase == .failed(message: "Try again."))
        service.loadFailure = nil
        await model.load()
        #expect(model.phase == .loaded)
    }
}

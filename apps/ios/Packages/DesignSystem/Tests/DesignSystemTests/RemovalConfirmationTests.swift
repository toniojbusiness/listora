import Testing
@testable import DesignSystem

/// The question before a removal: the word it waits for, and what its buttons wait for.
struct RemovalConfirmationTests {
    @Test(arguments: [
        "remove",
        "Remove",
        "REMOVE",
        "  remove ",
        "\"remove\"",
        "\u{201C}Remove\u{201D}",
        "remove.",
        "remove\n",
    ])
    func `the word is taken in any capitals, with spaces, quotes, or a full stop around it`(typed: String) {
        #expect(RemovalConfirmation.isTyped(typed))
    }

    @Test(arguments: ["", " ", "remov", "removed", "remove it", "re move", "delete", "yes", "ok"])
    func `nothing else is the word`(typed: String) {
        #expect(!RemovalConfirmation.isTyped(typed))
    }

    @Test
    func `a removal with one way to go ahead has one choice that waits for the word`() {
        let confirmation = RemovalConfirmation(
            id: "bin.delete.confirm",
            title: "Delete bin B-12?",
            message: "Its items stay in your inventory, in no bin.",
            confirm: "Delete bin",
            keep: "Keep the bin",
        )
        #expect(confirmation.choices == [.init(id: "bin.delete.confirm", title: "Delete bin")])
        #expect(confirmation.choices.map(\.removes) == [true])
        #expect(confirmation.keep == "Keep the bin")
    }

    @Test
    func `a choice that removes nothing does not wait for the word`() {
        let check = RemovalConfirmation.Choice(id: "check", title: "Check the items", removes: false)
        #expect(!check.removes)
        #expect(RemovalConfirmation.Choice(id: "discard", title: "Discard 3 photos").removes)
    }
}

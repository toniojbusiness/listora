import XCTest

/// Edit on a saved item, against the real API of the local stack: the item screen's Edit opens
/// the item's details with Save and Cancel; a changed title is saved and shows on the item, and
/// Cancel leaves the item as it was.
@MainActor
final class ItemEditUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testEditSavesAChangedTitleAndCancelChangesNothing() async throws {
        let stack = try E2EStack.fromEnvironment()
        let item = try await stack.seedReadyItem()
        launch(signedInTo: stack)
        let row = app.buttons["inventory.row.\(item.sku)"]
        try require(row.waitForExistence(timeout: 15), "the seeded item is not in the inventory")
        row.tap()
        let title = app.staticTexts["item.title"]
        try require(title.waitForExistence(timeout: 15), "the item did not open")
        let before = title.label

        // Edit opens the item as it is: Save stays off until something changes.
        let save = try openEditor()
        XCTAssertFalse(save.isEnabled, "Save is on with nothing changed")
        keepScreenshot("Edit item")
        try type(" edited", intoTitleWith: save)
        keepScreenshot("Edit item - changed")
        // Cancel leaves the item as it was.
        app.buttons["itemEdit.cancel"].tap()
        try require(save.waitForNonExistence(timeout: 10), "Cancel did not close the editor")
        XCTAssertEqual(title.label, before)

        // Changed again and saved, the item shows the new title.
        let saveAgain = try openEditor()
        try type(" edited", intoTitleWith: saveAgain)
        saveAgain.tap()
        try require(saveAgain.waitForNonExistence(timeout: 20), "Save did not close the editor")
        try require(
            title.wait(until: NSPredicate(format: "label == %@", before + " edited"), timeout: 15),
            "the item does not show the saved title: \(title.label)",
        )
        keepScreenshot("Item - edited")
    }

    /// Taps Edit on the item screen and answers the editor's Save button, once the form is there.
    private func openEditor() throws -> XCUIElement {
        let edit = app.buttons["item.edit"]
        try require(edit.waitForExistence(timeout: 15), "the item screen offers no Edit")
        edit.tap()
        let save = app.buttons["itemEdit.save"]
        try require(save.waitForExistence(timeout: 15), "Edit did not open the editor")
        try require(app.buttons["review.field.title"].waitForExistence(timeout: 15), "the editor has no title")
        return save
    }

    /// Opens the title's editor, types `text` at its end, and closes it: Save is then on.
    private func type(_ text: String, intoTitleWith save: XCUIElement) throws {
        app.buttons["review.field.title"].tap()
        let editor = app.textFields["review.editor.title"]
        try require(editor.waitForExistence(timeout: 5), "the title's editor did not open")
        editor.typeText(text)
        app.buttons["review.editor.done"].tap()
        try require(save.wait(until: NSPredicate(format: "isEnabled == true")), "Save stayed off after a change")
    }

    private func launch(signedInTo stack: E2EStack) {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        let inventory = app.areaButton("Inventory")
        XCTAssertTrue(inventory.waitForExistence(timeout: 10))
        inventory.tap()
    }

    /// Keeps a screenshot in the result bundle, passing or not, for reviewing the screens.
    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

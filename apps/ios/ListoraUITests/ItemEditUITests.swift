import XCTest

/// Edit on a saved item, against the real API of the local stack: the item screen's Edit opens
/// the item's details with Save and Cancel; a changed title is saved and shows on the item, and
/// Cancel leaves the item as it was. For an item that is part of a haul, Edit haul changes the
/// haul's total, and every item in it has its new share on the server.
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

    func testEditHaulChangesTheTotalAndEveryItemInItTakesItsNewShare() async throws {
        let stack = try E2EStack.fromEnvironment()
        let item = try await stack.seedReadyItem()
        let other = try await stack.seedReadyItem()
        // Ten items for $50: $5.00 each.
        try await stack.createHaul(itemIDs: [item.id, other.id], totalCents: 5000, count: 10, source: "Goodwill Bins")
        launch(signedInTo: stack)
        let row = app.buttons["inventory.row.\(item.sku)"]
        try require(row.waitForExistence(timeout: 15), "the seeded item is not in the inventory")
        row.tap()
        _ = try openEditor()

        // The item's cost has no field: the haul has an editor of its own.
        let share = app.staticTexts["itemEdit.haulCost"]
        try require(app.scroll(to: share), "an item in a haul does not say so")
        XCTAssertTrue(share.label.contains("$50.00 haul of 10"), share.label)
        let editHaul = app.buttons["itemEdit.editHaul"]
        try require(app.scroll(to: editHaul), "an item in a haul offers no Edit haul")
        editHaul.tap()
        let save = app.buttons["haulEdit.save"]
        try require(save.waitForExistence(timeout: 10), "Edit haul did not open")
        XCTAssertFalse(save.isEnabled, "Save is on with nothing changed")
        let consequence = app.staticTexts["haulEdit.consequence"]
        XCTAssertTrue(consequence.label.contains("All 2 items of this haul that are in Listora"), consequence.label)
        XCTAssertTrue(consequence.label.contains("Nothing changes on a shop."), consequence.label)
        keepScreenshot("Edit haul")

        // The total becomes $80: nothing is sent until Save.
        let total = app.textFields
            .matching(NSPredicate(format: "identifier == %@ OR label == %@", "haulEdit.total", "Total"))
            .firstMatch
        try require(total.waitForExistence(timeout: 5), "Edit haul has no total")
        try require(total.tapForFocus(), "the total did not take the keyboard")
        total.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + "80")
        try require(save.wait(until: NSPredicate(format: "isEnabled == true")), "Save stayed off after a change")
        let unsaved = try await stack.item(sku: item.sku)
        XCTAssertEqual(unsaved.haul?.total.amountCents, 5000, "the haul changed before Save")
        keepScreenshot("Edit haul - changed")
        save.tap()
        try require(save.waitForNonExistence(timeout: 20), "Save did not close Edit haul")

        // Back on Edit, the item says its new share, and the way out reads Done.
        try require(
            share.wait(until: NSPredicate(format: "label CONTAINS %@", "$80.00 haul of 10"), timeout: 15),
            "Edit does not show the haul's new total: \(share.label)",
        )
        let done = app.buttons["itemEdit.cancel"]
        XCTAssertEqual(done.label, "Done")
        keepScreenshot("Edit item - after the haul")
        done.tap()

        // The server has the haul's new total, and both items in it cost their share of it.
        for sku in [item.sku, other.sku] {
            let saved = try await stack.item(sku: sku)
            XCTAssertEqual(saved.haul?.total.amountCents, 8000)
            XCTAssertEqual(saved.haul?.itemCount, 10)
            XCTAssertEqual(saved.details.cost?.amountCents, 800)
            XCTAssertEqual(saved.details.purchaseSource, "Goodwill Bins")
        }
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

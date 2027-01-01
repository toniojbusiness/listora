import XCTest

/// Undoing a "same item" answer from the item's screen (docs/features/shop-removal.md, "Undoing
/// an answer"): her words are on the listing's own card, and the button says what goes back before
/// it does anything.
@MainActor
final class SameItemUITests: XCTestCase {
    private let app = XCUIApplication()
    private var server: StubAPIServer?

    override func setUp() async throws {
        continueAfterFailure = false
    }

    override func tearDown() async throws {
        server?.stop()
    }

    func testAnAnswerIsUndoneOnlyOnceSheHasReadWhatGoesBack() throws {
        let server = try StubAPIServer()
        try server.start()
        self.server = server
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": server.baseURL,
            "LISTORA_DEV_ACCESS_TOKEN": "stub-token",
        ]
        app.launchQuietly()
        app.areaButton("Inventory").tap()
        let row = app.buttons["inventory.row.AJ-000184"]
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the item is not in the inventory")
        row.tap()

        let undo = app.buttons["sameItem.poshmark.undo"]
        XCTAssertTrue(app.scroll(to: undo), "the answer is not on the Poshmark card")
        XCTAssertEqual(
            app.staticTexts["sameItem.poshmark.words"].label,
            "You said this Poshmark listing is the same item.",
        )
        keepScreenshot("Same item answer")

        // The first tap only says what goes back; keeping it changes nothing.
        undo.tap()
        let ask = app.alerts["It's a different item?"]
        XCTAssertTrue(ask.waitForExistence(timeout: 5), "nothing was asked")
        XCTAssertTrue(ask.staticTexts[StubAPIServer.undoExplanation].exists)
        keepScreenshot("What goes back")
        ask.buttons["Keep it as the same item"].tap()
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        XCTAssertFalse(server.requests.contains { $0.path.hasSuffix("/different-item") })

        undo.tap()
        XCTAssertTrue(ask.waitForExistence(timeout: 5))
        ask.buttons["It's a different item"].tap()
        XCTAssertTrue(
            app.staticTexts["The Poshmark listing is on its own item now"].waitForExistence(timeout: 10),
            "the screen does not say where the listing is",
        )
        XCTAssertTrue(undo.waitForNonExistence(timeout: 5))
        keepScreenshot("Undone")
        XCTAssertEqual(server.requests.count { $0.path.hasSuffix("/different-item") }, 1)
    }

    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

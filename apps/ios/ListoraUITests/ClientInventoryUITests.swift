import XCTest

/// The inventory section of a client's page: the items as a wall of photo cards, the toggle to a
/// plain list, and the shortcut that posts a client's ready items. The page is opened from a wide
/// window's sidebar, whose clients are the debug sample's (`LISTORA_SAMPLE_BUSINESS`) until the
/// Clients feature fills it; the items are `StubAPIServer`'s.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there.
@MainActor
final class ClientInventoryUITests: XCTestCase {
    private let app = XCUIApplication()
    private var server: StubAPIServer?

    override func setUp() async throws {
        continueAfterFailure = false
        let server = try StubAPIServer()
        try server.start()
        self.server = server
    }

    override func tearDown() async throws {
        server?.stop()
    }

    func testAClientsPageShowsItsItemsAsAPhotoWallOrAPlainList() throws {
        guard UIDevice.current.userInterfaceIdiom == .pad else {
            throw XCTSkip("A client's page opens from the sidebar, which only a wide window (an iPad's) has.")
        }
        app.launchEnvironment["LISTORA_RESET_LOCAL_DATA"] = "1"
        app.launchEnvironment["LISTORA_DEV_ACCESS_TOKEN"] = "stub-token"
        app.launchEnvironment["LISTORA_DEV_API_BASE_URL"] = try XCTUnwrap(server).baseURL
        app.launchEnvironment["LISTORA_SAMPLE_BUSINESS"] = "1"
        app.launchQuietly()
        let sidebar = app.otherElements["sidebar"]
        XCTAssertTrue(sidebar.waitForExistence(timeout: 15), "no sidebar")

        // A client's page: the wall, a card per item, and the posting shortcut.
        sidebar.buttons["Client 1"].tap()
        XCTAssertTrue(app.staticTexts["clientPage.heading"].waitForExistence(timeout: 5))
        let wall = app.otherElements["clientPage.wall"]
        XCTAssertTrue(wall.waitForExistence(timeout: 10), "no photo wall")
        let card = app.buttons["clientInventory.item.AJ-000184"]
        XCTAssertTrue(card.waitForExistence(timeout: 5), "the item has no card")
        XCTAssertTrue(card.label.contains("Lululemon Align pant"), card.label)
        XCTAssertTrue(card.label.contains("Ready to list"), card.label)
        XCTAssertEqual(app.buttons["clientPosting.open"].label, "Post all of Client 1's ready items to...")
        try shot("client-wall")

        // The toggle flips to a plain list and back; the choice holds on the next client's page.
        let toggle = app.buttons["clientInventory.layout"]
        XCTAssertEqual(toggle.label, "Show as list")
        toggle.tap()
        XCTAssertTrue(app.otherElements["clientPage.list"].waitForExistence(timeout: 5), "no plain list")
        XCTAssertFalse(wall.exists)
        XCTAssertTrue(card.exists)
        try shot("client-list")
        sidebar.buttons["Everyone"].tap()
        XCTAssertTrue(app.otherElements["clientPage.list"].waitForExistence(timeout: 10))
        // Everyone's page mixes clients: no one client's shortcut.
        XCTAssertFalse(app.buttons["clientPosting.open"].exists)
        XCTAssertEqual(toggle.label, "Show as photo wall")
        toggle.tap()
        XCTAssertTrue(wall.waitForExistence(timeout: 5))
        try shot("everyone-wall")
    }

    /// Saves the screen once it has settled, when the runner asks for screenshots.
    private func shot(_ name: String, settle: TimeInterval = 1.5) throws {
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let directory = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try app.screenshot().pngRepresentation.write(to: directory.appending(path: "ipad-\(name).png"))
    }
}

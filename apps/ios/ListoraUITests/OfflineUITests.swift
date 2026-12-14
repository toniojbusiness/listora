import XCTest

/// Looking things up with no connection (docs/features/offline.md), against `StubAPIServer`,
/// whose connection the test cuts and restores: Inventory shows what it read last and says when,
/// offers no change that needs the server, and reads the server again once it can.
///
/// The saved copies are kept per account, by the sign-in's identity, so the test signs in with a
/// token that names one (a dev token is otherwise opaque, and nothing is kept for it).
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there.
@MainActor
final class OfflineUITests: XCTestCase {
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

    /// A token shaped as a sign-in's: an issuer and a subject name the account. The stub server
    /// accepts any token.
    private var sessionToken: String {
        func part(_ object: [String: String]) -> String {
            let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data()
            return data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }
        let header = part(["alg": "HS256", "typ": "JWT"])
        let claims = part(["iss": "listora-ui-test", "sub": "offline-seller"])
        return "\(header).\(claims).c2lnbmF0dXJl"
    }

    /// One of the app's areas: a tab of the rail on an iPhone, a row of the sidebar in an iPad's
    /// wide window. The test may ask what it drives; the app never does.
    private func tab(_ name: String) {
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let button = (isPad ? app.otherElements["sidebar"] : app.tabRail).buttons[name]
        XCTAssertTrue(button.waitForExistence(timeout: 15), "no \(name) tab")
        button.tap()
    }

    func testInventoryShowsItsSavedCopyWithNoConnectionAndTheServersAgainOnceItIsBack() throws {
        let server = try XCTUnwrap(server)
        app.launchEnvironment["LISTORA_RESET_LOCAL_DATA"] = "1"
        app.launchEnvironment["LISTORA_DEV_ACCESS_TOKEN"] = sessionToken
        app.launchEnvironment["LISTORA_DEV_API_BASE_URL"] = server.baseURL
        app.launchQuietly()

        // With a connection: the item, read from the server, and nothing about a saved copy.
        tab("Inventory")
        let row = app.buttons["inventory.row.AJ-000184"]
        XCTAssertTrue(row.waitForExistence(timeout: 15), "the item is not listed")
        let banner = app.descendants(matching: .any)["inventory.savedCopy"]
        XCTAssertFalse(banner.exists)
        let select = app.buttons["inventory.select"]
        XCTAssertTrue(select.isEnabled)

        // The connection goes. The list reads the server each time it appears: it shows what it
        // read last, says when, and says what it cannot do.
        server.cutConnection()
        tab("Today")
        tab("Inventory")
        XCTAssertTrue(banner.waitForExistence(timeout: 30), "nothing says the list is a saved copy")
        XCTAssertTrue(banner.label.contains("Can't reach Listora"), banner.label)
        XCTAssertTrue(banner.label.contains("Showing your saved copy. Last updated today at"), banner.label)
        XCTAssertTrue(banner.label.contains("Posting and other changes need the internet."), banner.label)
        XCTAssertTrue(row.exists, "the saved item is not shown")
        XCTAssertFalse(select.isEnabled, "items can be chosen for a change with no connection")
        try shot("inventory-saved-copy")

        // Back online, Try again reads the server, and the list is the server's again.
        server.restoreConnection()
        app.buttons["Try again"].tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: banner)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 30), .completed, "the saved copy is still shown")
        XCTAssertTrue(row.exists)
        XCTAssertTrue(select.isEnabled)
    }

    /// Saves the screen once it has settled, when the runner asks for screenshots.
    private func shot(_ name: String, settle: TimeInterval = 1.5) throws {
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let directory = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        try app.screenshot().pngRepresentation.write(to: directory.appending(path: "\(device)-offline-\(name).png"))
    }
}

import XCTest

/// The app's frame on whatever simulator runs it: a sidebar in an iPad's wide window, the tab
/// rail on an iPhone, and the consignment features' places in both (the sidebar's clients, a
/// client's page, Settings > Business), filled by the debug sample (`LISTORA_SAMPLE_BUSINESS`)
/// until those features exist. The API is `StubAPIServer`.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-<portrait|landscape>-<screen>.png`.
@MainActor
final class ShellUITests: XCTestCase {
    private let app = XCUIApplication()
    private var server: StubAPIServer?

    /// The simulator is an iPad, whose full-screen window is wide. The test may ask what it
    /// drives; the app never does, it follows its window's width.
    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
        let server = try StubAPIServer()
        try server.start()
        self.server = server
        XCUIDevice.shared.orientation = .portrait
    }

    override func tearDown() async throws {
        XCUIDevice.shared.orientation = .portrait
        server?.stop()
    }

    private func launch(sample: Bool) throws {
        app.launchEnvironment["LISTORA_RESET_LOCAL_DATA"] = "1"
        app.launchEnvironment["LISTORA_DEV_ACCESS_TOKEN"] = "stub-token"
        app.launchEnvironment["LISTORA_DEV_API_BASE_URL"] = try XCTUnwrap(server).baseURL
        if sample {
            app.launchEnvironment["LISTORA_SAMPLE_BUSINESS"] = "1"
        }
        app.launchQuietly()
        XCTAssertTrue(app.staticTexts["today.count"].waitForExistence(timeout: 15), "Today did not load")
    }

    func testAWideWindowHasTheSidebarAndANarrowOneTheTabRail() throws {
        try launch(sample: true)
        let sidebar = app.otherElements["sidebar"]
        guard isPad else {
            XCTAssertTrue(app.tabRail.exists)
            XCTAssertFalse(sidebar.exists, "an iPhone's narrow window has no sidebar")
            try shot("today")
            return
        }

        XCTAssertTrue(sidebar.waitForExistence(timeout: 5))
        XCTAssertFalse(app.tabRail.exists, "the sidebar takes the tab rail's place")
        for title in ["Today", "Inventory", "Add", "Tasks", "Sales"] {
            XCTAssertTrue(sidebar.buttons[title].exists, "missing \(title) in the sidebar")
        }
        XCTAssertTrue(sidebar.buttons["Today"].isSelected)
        for client in ["Everyone", "Client 1", "Client 2", "Client 3", "My own"] {
            XCTAssertTrue(sidebar.buttons[client].exists, "missing \(client) in the sidebar")
        }
        try shot("today")

        // Each area's screen shows beside the sidebar.
        for (title, screen) in [
            ("Inventory", "Inventory"),
            ("Add", "Add Item"),
            ("Tasks", "Tasks"),
            ("Sales", "Sales"),
        ] {
            sidebar.buttons[title].tap()
            XCTAssertTrue(app.navigationBars[screen].waitForExistence(timeout: 5), "no \(screen) screen")
            XCTAssertTrue(sidebar.buttons[title].isSelected)
        }

        // A client's row opens their page, headed with their name and letters.
        sidebar.buttons["Client 1"].tap()
        let heading = app.staticTexts["clientPage.heading"]
        XCTAssertTrue(heading.waitForExistence(timeout: 5))
        XCTAssertEqual(heading.label, "Client 1 - Morgan Lee - ML")
        XCTAssertTrue(sidebar.buttons["Client 1"].isSelected)
        XCTAssertFalse(sidebar.buttons["Sales"].isSelected)
        try shot("client")

        // Turned on its side the window is still wide: the sidebar and the page stay.
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(sidebar.waitForExistence(timeout: 5))
        XCTAssertTrue(heading.waitForExistence(timeout: 5), "the client's page did not survive the turn")
        try shot("client", orientation: "landscape")
        sidebar.buttons["Everyone"].tap()
        XCTAssertEqual(app.staticTexts["clientPage.heading"].label, "Everyone")
        try shot("everyone", orientation: "landscape")
        sidebar.buttons["Today"].tap()
        XCTAssertTrue(app.staticTexts["today.count"].waitForExistence(timeout: 5))
        try shot("today", orientation: "landscape")
    }

    /// A seller with clients still has five tabs in a narrow window, each opening straight to its
    /// screen. The clients' page was once a sixth tab, and a narrow window moves the tabs past the
    /// fourth into the system's More list: Sales then opened behind a back button.
    func testInANarrowWindowEveryTabOpensWithNothingToGoBackTo() throws {
        guard !isPad else {
            throw XCTSkip("An iPad's full-screen window is wide: it has the sidebar, not the tab rail.")
        }
        try launch(sample: true)
        for (title, screen) in [("Tasks", "Tasks"), ("Sales", "Sales"), ("Inventory", "Inventory")] {
            app.tabRail.buttons[title].tap()
            XCTAssertTrue(app.navigationBars[screen].waitForExistence(timeout: 5), "no \(screen) screen")
            XCTAssertEqual(app.navigationBars.count, 1, "\(screen) sits under another navigation bar")
            XCTAssertFalse(app.navigationBars["More"].exists, "\(screen) opened from the system's More list")
            for back in ["More", "Back"] {
                XCTAssertFalse(app.navigationBars.buttons[back].exists, "\(screen) has a \(back) button")
            }
        }
    }

    func testSettingsListsTheBusinessFeatures() throws {
        try launch(sample: true)
        openSettings()
        // Settings builds its rows as they scroll in, and the Business rows are far down it.
        for row in ["clients", "pickups", "money", "backup", "clientUpdates"] {
            XCTAssertTrue(app.scroll(to: app.buttons["settings.business.\(row)"]), "missing the \(row) row")
        }
        try shot("settings-business")
        let money = app.buttons["settings.business.money"]
        XCTAssertTrue(app.scroll(to: money, down: true, swipes: 3), "the Money row scrolled out of reach")
        money.tap()
        XCTAssertTrue(app.navigationBars["Money"].waitForExistence(timeout: 5))
    }

    /// Without the sample the app shows what is really wired, whichever consignment features
    /// that is: the frame stands by itself, and a heading (the sidebar's Clients, Settings'
    /// Business) shows exactly when something is under it, so an empty slot leaves no trace.
    func testWithoutTheSampleAHeadingShowsOnlyOverWhatIsWired() throws {
        try launch(sample: false)
        if isPad {
            let sidebar = app.otherElements["sidebar"]
            XCTAssertTrue(sidebar.waitForExistence(timeout: 5))
            for title in ["Today", "Inventory", "Add", "Tasks", "Sales"] {
                XCTAssertTrue(sidebar.buttons[title].exists, "missing \(title) in the sidebar")
            }
            let clientRows = sidebar.descendants(matching: .any)
                .matching(NSPredicate(format: "identifier BEGINSWITH %@", "sidebar.clients."))
                .count
            XCTAssertEqual(
                sidebar.staticTexts["Clients"].exists, clientRows > 0,
                "the Clients heading shows exactly over client rows (\(clientRows))",
            )
        } else {
            XCTAssertTrue(app.tabRail.exists)
        }
        openSettings()
        // Settings builds its rows as they scroll in: what shows of Business is gathered on the
        // way down to Help, near the foot of the list.
        let help = app.buttons["settings.help"]
        var rows: Set<String> = []
        var showsHeading = false
        for _ in 0 ..< 24 {
            for row in ["clients", "pickups", "money", "backup", "clientUpdates"]
                where app.buttons["settings.business.\(row)"].exists
            {
                rows.insert(row)
            }
            showsHeading = showsHeading || app.staticTexts["Business"].exists
            if help.exists, help.isHittable {
                break
            }
            app.swipeUp()
        }
        XCTAssertTrue(help.exists, "Settings did not scroll to Help")
        XCTAssertEqual(
            showsHeading, !rows.isEmpty,
            "the Business heading shows exactly over the wired features' rows (\(rows.sorted()))",
        )
    }

    /// The sidebar's own row on a wide window, the header's avatar on a narrow one.
    private func openSettings() {
        let sidebarRow = app.buttons["sidebar.settings"]
        if sidebarRow.exists {
            sidebarRow.tap()
        } else {
            app.buttons["settings.open"].firstMatch.tap()
        }
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    }

    /// Saves the screen once it has settled, when the runner asks for screenshots.
    private func shot(_ name: String, orientation: String = "portrait", settle: TimeInterval = 1.5) throws {
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let directory = URL(filePath: path, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = "\(isPad ? "ipad" : "iphone")-\(orientation)-\(name).png"
        let screenshot = XCUIScreen.main.screenshot()
        try screenshot.pngRepresentation.write(to: directory.appending(path: file))
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = file
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

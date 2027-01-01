import XCTest

/// The steps `FullStackUITests` shares. Each checks itself with `try require(...)`, which ends the
/// test at the step that broke (Require.swift): after a failed `XCTAssert` an `async` test runs
/// on, and on CI every later wait then ran out, up to the test's 10 minutes (December 2026).
extension FullStackUITests {
    /// The full stack with no fault left by an earlier test, and Poshmark and Mercari unlinked,
    /// so nothing waits for a phone an earlier test linked them on (each test starts with fresh
    /// local data, so this phone holds no session).
    func prepared() async throws -> FullStack {
        let full = try FullStack.fromEnvironment()
        try await full.clearAllFaults()
        for marketplace in ["poshmark", "mercari"] {
            try await full.stack.unlink(marketplace)
        }
        return full
    }

    /// Opens the app signed in with a dev session, on fresh local data.
    func launch(token: String, email: String, full: FullStack, fixturePhotos: Bool = false) throws {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": full.stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": token,
            "LISTORA_DEV_ACCESS_EMAIL": email,
        ]
        if fixturePhotos {
            app.launchEnvironment["LISTORA_FIXTURE_PHOTOS"] = try fixturesPath()
        }
        app.launchQuietly()
        skipGettingStartedIfShown()
        try require(app.areaButton("Inventory").waitForExistence(timeout: 15), "the tabs did not show")
    }

    /// From a signed-out launch: the welcome screen, the seller's email, and the code the dev
    /// sign-in printed (what their email would show), then the tabs.
    func signIn(_ full: FullStack) async throws {
        app.launchEnvironment = try [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": full.stack.apiURL.absoluteString,
            "LISTORA_FIXTURE_PHOTOS": fixturesPath(),
        ]
        app.launchQuietly()
        try require(element("signIn.welcome").waitForExistence(timeout: 15), "no welcome screen")
        try require(!app.shell.exists, "the tabs show only once signed in")
        let email = app.textFields["signIn.email"]
        try require(email.waitForExistence(timeout: 5), "no email field")
        email.tap()
        email.typeText(full.stack.email)
        app.buttons["signIn.continue"].tap()
        let code = app.textFields["signIn.code"]
        try require(code.waitForExistence(timeout: 15), "no code screen")
        keepScreenshot("Enter the code")
        try await code.typeText(full.signInCode(for: full.stack.email))
        app.buttons["signIn.signIn"].tap()
        skipGettingStartedIfShown()
        try require(app.areaButton("Today").waitForExistence(timeout: 15), "signing in shows the tabs")
        keepScreenshot("Signed in")
    }

    /// The first sign-in shows the getting-started guide over the app.
    func skipGettingStartedIfShown() {
        let skip = app.buttons["gettingStarted.skip"]
        if skip.waitForExistence(timeout: 5) {
            skip.tap()
        }
    }

    /// Settings opens from the avatar on Today.
    func openSettings() throws {
        app.areaButton("Today").tap()
        let settings = app.buttons["settings.open"]
        try require(settings.waitForExistence(timeout: 15), "no Settings\n\(app.debugDescription)")
        settings.tap()
    }

    /// Settings > Link accounts: signs in on each marketplace's fake site in the app's own web
    /// view, and waits until this iPhone's session check says Linked; then closes Settings.
    func linkOnThisPhone(_: FullStack, _ marketplaces: [String]) async throws {
        try openSettings()
        let linkAccounts = app.buttons["settings.linkAccounts"]
        try require(linkAccounts.waitForExistence(timeout: 15), "no Link accounts\n\(app.debugDescription)")
        linkAccounts.tap()
        for marketplace in marketplaces {
            let status = element("linkAccounts.status.\(marketplace)")
            // The list waits on the API, which answered in 30 to 40 seconds right after a launch
            // on the busy CI runner (run 49033035394), as PhoneExecutionUITests found.
            try require(status.waitForExistence(timeout: 60), "no \(marketplace) row\n\(app.debugDescription)")
            app.buttons["linkAccounts.link.\(marketplace)"].tap()
            // Mercari signs in with an email; Poshmark with a username, which has no "@".
            try signInOnFakeSite(username: marketplace == "mercari" ? "e2e-seller@listora.test" : "e2e_seller")
            try require(
                waitForLabel(of: status, "Linked", timeout: 120),
                "\(marketplace): \(status.label) \(element("linkAccounts.detail.\(marketplace)").label)",
            )
            let runsOn = element("linkAccounts.runsOn.\(marketplace)").label
            try require(runsOn.hasPrefix("Runs on this \(XCUIApplication.deviceName)"), runsOn)
        }
        keepScreenshot("Linked on this iPhone")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["settings.done"].tap()
    }

    /// Signs in on the fake marketplace's sign-in page in the app's web view (any name and
    /// password do), then hands the session to Listora.
    func signInOnFakeSite(username: String) throws {
        let web = app.webViews.firstMatch
        let name = web.textFields.firstMatch
        try require(name.waitForExistence(timeout: 20), "the sign-in page did not load\n\(app.debugDescription)")
        name.tap()
        name.typeText(username)
        let password = web.secureTextFields.firstMatch
        password.tap()
        // Return submits the form: WebKit zooms into a focused field, which can leave the button
        // off screen.
        password.typeText("not-for-listora\n")
        try require(password.waitForNonExistence(timeout: 30), "the fake site did not sign in")
        app.buttons["signIn.done"].tap()
    }

    /// Imports the fixture photos, waits for the AI draft, and saves it at the recommended price
    /// with its cost. Returns the new item's SKU.
    func createItemFromPhotos() throws -> String {
        app.areaButton("Add").tap()
        let importPhotos = app.buttons["addItem.importPhotos"]
        try require(importPhotos.waitForExistence(timeout: 10), "no Import photos")
        importPhotos.tap()
        try require(app.buttons["photo.tile.2"].waitForExistence(timeout: 30), "the photos did not import")
        let review = app.buttons["draft.review"]
        try require(review.waitForExistence(timeout: 5), "no Review")
        review.tap()

        // The upload, the photo processing, and the fake AI's analysis.
        let proceed = app.buttons["review.continue"]
        try require(proceed.waitForExistence(timeout: 120), "the review never appeared")
        let brand = app.buttons["review.field.brand"]
        try require(waitForLabel(of: brand, "Brand, Levi's, From AI", timeout: 10, contains: true), brand.label)
        keepScreenshot("Review")
        proceed.tap()

        let amount = app.staticTexts["cost.amount"]
        try require(amount.waitForExistence(timeout: 10), "no cost screen")
        app.buttons["keypad.8"].tap()
        let cost = amount.value as? String
        try require(cost == "$8", "the cost reads \(cost ?? "nothing")")
        app.buttons["cost.continue"].tap()

        let recommended = app.buttons["price.tier.recommended"]
        try require(recommended.waitForExistence(timeout: 15), "no recommended price")
        try require(recommended.label.contains("$30.00"), recommended.label)
        recommended.tap()
        app.buttons["price.save"].tap()
        // The saved screen shows no system code; its handle carries it.
        let saved = app.systemCode(after: "saved.item.")
        try require(saved != nil, "the item was not saved")
        keepScreenshot("Saved")
        app.buttons["saved.done"].tap()
        return saved ?? ""
    }

    /// Opens the item from the Inventory list. On CI the tap on Inventory right after the saved
    /// screen's Done did not switch tabs (the Add tab was still closing that screen; runs
    /// 48404755592 and 49033035394), so the tab is tapped until it is selected, as
    /// AssistedTasksUITests does.
    func openItem(sku: String) throws {
        let inventory = app.areaButton("Inventory")
        let row = app.buttons["inventory.row.\(sku)"]
        for attempt in 0 ..< 3 where attempt == 0 || !inventory.isSelected {
            inventory.tap()
            _ = row.waitForExistence(timeout: 2)
        }
        try require(inventory.isSelected, "the Inventory tab did not open")
        try require(row.waitForExistence(timeout: 20), "\(sku) is not in the inventory")
        row.tap()
        try require(status("ebay").waitForExistence(timeout: 15), "the item screen did not open")
    }

    /// List on eBay, with the other three switched on too: each marketplace's version is
    /// reviewed and sent in turn.
    func listEverywhere() throws {
        try require(waitForLabel(of: status("ebay"), "Not listed", timeout: 15), statusLabel("ebay"))
        app.buttons["marketplace.ebay.action.list"].tap()
        let next = app.buttons["listing.next"]
        try require(next.waitForExistence(timeout: 10), "the listing sheet did not open")
        for marketplace in Self.marketplaces where marketplace != "ebay" {
            let choice = app.switches["listing.choose.\(marketplace)"]
            try require(choice.waitForExistence(timeout: 10), "\(marketplace) is not on the listing sheet")
            try require(choice.isEnabled, "\(marketplace) is not offered: \(choice.label)")
            if choice.value as? String != "1" {
                choice.swipeUpIfHidden(in: app)
                // The switch sits at the card's trailing edge.
                choice.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
            }
            try require(waitForValue(of: choice, "1"), "\(marketplace) is not chosen")
        }
        try require(next.label == "Review 4 listings", next.label)
        keepScreenshot("Choose marketplaces")
        next.tap()

        let publish = app.buttons["listing.publish"]
        for marketplace in Self.marketplaces {
            let title = "Publish to \(name(marketplace))"
            try require(waitForLabel(of: publish, title, timeout: 15), "\(title): \(publish.label)")
            let listingTitle = app.textFields["listing.title"].value as? String ?? ""
            try require(!listingTitle.isEmpty, "\(name(marketplace))'s version has no title")
            publish.tap()
        }
        try require(waitForAbsence(of: publish, timeout: 15), "the listing sheet did not close")
    }

    /// Every marketplace's listing reads "For sale (confirmed by ...)": eBay and Depop from their
    /// APIs, Poshmark and Mercari once this iPhone has run them.
    func waitForActiveEverywhere() throws {
        for marketplace in Self.marketplaces {
            let label = "For sale (confirmed by \(name(marketplace)))"
            try require(
                waitForLabel(of: scrolledTo(status(marketplace)), label, timeout: 240),
                "\(marketplace): \(statusLabel(marketplace))",
            )
        }
    }

    /// Opens the item from the inventory again until `done` holds: the item screen reads the
    /// server when it opens, as when the seller comes back to it after a sale.
    func reopenUntil(sku: String, timeout: TimeInterval, _ done: () -> Bool) throws -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if status("ebay").waitForExistence(timeout: 2), done() {
                return true
            }
            sleep(3)
            if done() {
                return true
            }
            app.navigationBars.buttons.element(boundBy: 0).tap()
            try openItem(sku: sku)
        }
        return done()
    }

    func status(_ marketplace: String) -> XCUIElement {
        element("marketplace.\(marketplace).status")
    }

    /// The marketplace's status on the item screen, scrolled into view first (rows below the
    /// fold may not be built yet).
    func statusLabel(_ marketplace: String) -> String {
        openShops()
        return scrolledTo(status(marketplace)).label
    }

    /// A sold item's shops are folded away under one row: opened, once, to read them.
    func openShops() {
        let toggle = app.buttons["item.shops.toggle"].firstMatch
        guard toggle.exists, !toggle.label.hasPrefix("Hide") else { return }
        scrolledTo(toggle).tap()
    }

    func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    /// `element` once it is on screen: swipes up, then back down, a few times at most.
    @discardableResult
    func scrolledTo(_ element: XCUIElement) -> XCUIElement {
        for direction in [true, false] {
            for _ in 0 ..< 4 where !(element.exists && element.isHittable) {
                if direction {
                    app.swipeUp()
                } else {
                    app.swipeDown()
                }
            }
        }
        return element
    }

    func name(_ marketplace: String) -> String {
        Self.names[marketplace] ?? marketplace
    }

    func statuses() -> String {
        Self.marketplaces.map { "\($0): \(element("marketplace.\($0).status").label)" }.joined(separator: ", ")
            + ", run: \(element("item.delistRun").label)"
    }

    func fixturesPath() throws -> String {
        try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Fixtures", withExtension: nil))
            .path(percentEncoded: false)
    }

    /// Keeps a screenshot in the result bundle, passing or not, for reviewing the screens.
    func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func waitForLabel(
        of element: XCUIElement,
        _ label: String,
        timeout: TimeInterval,
        contains: Bool = false,
    ) -> Bool {
        let predicate = NSPredicate(format: contains ? "label CONTAINS %@" : "label == %@", label)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    func waitForValue(of element: XCUIElement, _ value: String, timeout: TimeInterval = 5) -> Bool {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", value),
            object: element,
        )
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    func waitForEnabled(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "isEnabled == true"),
            object: element,
        )
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    func waitForAbsence(of element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }
}

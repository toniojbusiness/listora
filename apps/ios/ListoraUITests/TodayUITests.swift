import XCTest

/// The Today tab, the app's home: its cards, each card's one action, finished work dropping off,
/// the calm all-caught-up state, and the morning summary setting.
@MainActor
final class TodayUITests: XCTestCase {
    private let app = XCUIApplication()
    private var server: StubAPIServer?

    override func setUp() async throws {
        continueAfterFailure = false
    }

    override func tearDown() async throws {
        server?.stop()
    }

    /// Against the stub, which answers a card of every kind: each action opens its screen, and once
    /// the work is done the screen says the seller is all caught up.
    func testCardsOpenTheirScreensAndTheDayEndsCaughtUp() throws {
        let server = try StubAPIServer()
        try server.start()
        self.server = server
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": server.baseURL,
            "LISTORA_DEV_ACCESS_TOKEN": "stub-token",
        ]
        app.launchQuietly()

        // Today is the first tab and opens first, most urgent card on top.
        XCTAssertTrue(app.areaButton("Today").waitForExistence(timeout: 10))
        XCTAssertTrue(app.areaButton("Today").isSelected)
        let ship = card(StubAPIServer.shipCardID)
        XCTAssertTrue(ship.waitForExistence(timeout: 10), "no ship card")
        XCTAssertTrue(app.staticTexts["3 things need you"].exists)
        XCTAssertTrue(ship.staticTexts["Ship Lululemon Align pant"].exists)
        XCTAssertTrue(ship.staticTexts["Urgent"].exists)
        XCTAssertTrue(ship.staticTexts["B-12 · Garage shelf 3"].exists)
        XCTAssertTrue(
            ship.staticTexts["Ship by today"].exists || ship.staticTexts["Ship by tomorrow"].exists,
            "no ship-by date on the card",
        )
        XCTAssertTrue(card(StubAPIServer.reconnectCardID).exists)
        keepScreenshot("Today")

        // Reconnect opens the marketplace connections.
        action(StubAPIServer.reconnectCardID).tap()
        XCTAssertTrue(app.navigationBars["Marketplaces"].waitForExistence(timeout: 5))
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // The drafts card opens the drafts: this iPhone has none, so the server's, in Inventory.
        let drafts = action(StubAPIServer.draftsCardID)
        scroll(to: drafts)
        drafts.tap()
        XCTAssertTrue(app.navigationBars["Inventory"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.areaButton("Inventory").isSelected)

        // The money summary: this week next to last week, and the profit the server knows.
        app.areaButton("Today").tap()
        let sales = app.descendants(matching: .any)["today.money.sales"]
        scroll(to: sales)
        XCTAssertTrue(sales.label.contains("$142"), sales.label)
        XCTAssertTrue(sales.label.contains("$44 more than last week"), sales.label)
        let profit = app.descendants(matching: .any)["today.money.profit"]
        XCTAssertTrue(profit.label.contains("$61.50"), profit.label)
        XCTAssertTrue(profit.label.contains("Not counting 1 sale"), profit.label)

        // Everything is done: the next look at Today is all caught up.
        server.setToday(.caughtUp)
        app.areaButton("Inventory").tap()
        app.areaButton("Today").tap()
        XCTAssertTrue(app.staticTexts["You're all caught up"].waitForExistence(timeout: 10))
        XCTAssertFalse(card(StubAPIServer.shipCardID).exists)
        keepScreenshot("All caught up")
    }

    /// Thirty orders at once: each is on the page with its own buttons, the last one is a few swipes
    /// away, and the marketplace issue under them has Retry. Every screenful passes the audit.
    func testThirtyOrdersAreOnOnePageWithTheirButtons() throws {
        let server = try StubAPIServer()
        try server.start()
        self.server = server
        server.setToday(.manyOrders)
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": server.baseURL,
            "LISTORA_DEV_ACCESS_TOKEN": "stub-token",
        ]
        app.launchQuietly()

        let first = app.buttons["today.order.\(StubAPIServer.orderSaleID(1)).pack"]
        XCTAssertTrue(first.waitForExistence(timeout: 10), "no orders")
        XCTAssertTrue(app.staticTexts["31 things need you"].exists)
        XCTAssertEqual(first.label, "Pack: Vintage denim jacket 1")
        keepScreenshot("Thirty orders")
        try app.performAccessibilityAudit(for: [
            .dynamicType,
            .hitRegion,
            .elementDetection,
            .sufficientElementDescription,
        ])

        let last = app.buttons["today.order.\(StubAPIServer.orderSaleID(30)).pack"]
        for _ in 0 ..< 14 where !last.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(last.isHittable, "the last order is out of reach")
        let retry = app.buttons["today.issue.issue:\(StubAPIServer.issueOperationID).action"]
        for _ in 0 ..< 3 where !retry.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(retry.isHittable, "no Retry on the issue")
        XCTAssertEqual(retry.label, "Retry")
        keepScreenshot("Marketplace issue")
    }

    /// The morning summary setting saves the seller's time with this device's time zone.
    func testTheMorningSummarySettingSavesWithTheDeviceTimeZone() throws {
        let server = try StubAPIServer()
        try server.start()
        self.server = server
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": server.baseURL,
            "LISTORA_DEV_ACCESS_TOKEN": "stub-token",
        ]
        app.launchQuietly()
        let bell = app.buttons["today.summarySettings"]
        XCTAssertTrue(bell.waitForExistence(timeout: 10))
        bell.tap()
        let enabled = app.switches["summarySettings.enabled"]
        XCTAssertTrue(enabled.waitForExistence(timeout: 5))
        XCTAssertEqual(enabled.value as? String, "1")
        // The switch's own control, not its label. A tap while the sheet is still sliding in is
        // lost on CI (the save then sent enabled: true), so it taps until the switch reads off.
        let off = NSPredicate(format: "value == %@", "0")
        for _ in 0 ..< 3 where enabled.value as? String != "0" {
            enabled.switches.firstMatch.tap()
            _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: off, object: enabled)], timeout: 3)
        }
        XCTAssertEqual(enabled.value as? String, "0", "the switch did not turn off")
        keepScreenshot("Morning summary")
        app.buttons["summarySettings.save"].tap()
        XCTAssertTrue(enabled.waitForNonExistence(timeout: 5), "the sheet did not close after saving")

        let saved = server.requests.last { $0.method == "PUT" && $0.path == "/v1/today/settings" }
        let body = try XCTUnwrap(saved?.body)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any])
        XCTAssertEqual(json["enabled"] as? Bool, false)
        XCTAssertEqual(json["time"] as? String, "08:00")
        XCTAssertEqual(json["timeZone"] as? String, TimeZone.current.identifier)
    }

    /// Against the local stack (the real API working out where each order stands): a sold item is
    /// packed from Today with one tap, the undo puts it back, and it is shipped from there too,
    /// none of it opening the sale.
    func testAnOrderIsPackedShippedAndTakenBackFromToday() async throws {
        let stack = try E2EStack.fromEnvironment()
        let sold = try await stack.seedSoldItem()
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()

        let order = "today.order.\(sold.saleId)"
        let row = app.buttons[order]
        XCTAssertTrue(row.waitForExistence(timeout: 15), "no order for the sold item")
        XCTAssertTrue(row.label.contains("Wrangler Western Shirt"), row.label)
        XCTAssertTrue(row.label.contains("Bin B-12"), row.label)
        XCTAssertFalse(card("ship:\(sold.saleItemId)").exists, "its ship card says it a second time")
        let pack = app.buttons["\(order).pack"]
        scroll(to: pack)
        keepScreenshot("Order to pack")

        pack.tap()
        let undoPack = app.buttons["\(order).undoPack"]
        XCTAssertTrue(undoPack.waitForExistence(timeout: 10), "not in To Ship")
        XCTAssertFalse(pack.exists)
        keepScreenshot("Order to ship")
        scroll(to: undoPack)
        undoPack.tap()
        XCTAssertTrue(pack.waitForExistence(timeout: 10), "the undo did not put it back in To Pack")

        let ship = app.buttons["\(order).ship"]
        scroll(to: ship)
        ship.tap()
        XCTAssertTrue(ship.waitForNonExistence(timeout: 10), "a shipped order is still to ship")
        let completed = app.buttons["today.section.completed.toggle"]
        XCTAssertTrue(completed.waitForExistence(timeout: 10), "no Completed")
        scroll(to: completed)
        completed.tap()
        XCTAssertTrue(app.buttons["\(order).undoShip"].waitForExistence(timeout: 5), "no undo later")
        keepScreenshot("Order completed")
    }

    // MARK: Helpers

    private func card(_ id: String) -> XCUIElement {
        app.descendants(matching: .any)["today.card.\(id)"]
    }

    private func action(_ id: String) -> XCUIElement {
        app.buttons["today.action.\(id)"]
    }

    /// Scrolls the screen until `element` is on it.
    private func scroll(to element: XCUIElement) {
        for _ in 0 ..< 6 where !element.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(element.isHittable, "\(element) is not on screen")
    }

    /// Keeps a screenshot in the result bundle, passing or not, for reviewing the screens.
    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

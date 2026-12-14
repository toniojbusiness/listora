import XCTest

/// Pickups and the 90-day clock against the local stack (docs/features/pickups.md): a pickup
/// past its 90 days is a Today card that opens the client's Give back list; "Returned" on a
/// listed item records the day and its eBay listing comes down on the fake eBay; a new pickup
/// starts with 90 days left; Settings > Business > Pickups says what is due back; and a returned
/// item leaves Inventory's Ready to list and says "Returned" until the return is undone. Every
/// client and item is invented and made for the test (the control endpoint's
/// `POST /pickups/give-back`), so it holds whatever the stack's account already has.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-pickups-<step>.png`.
@MainActor
final class PickupsUITests: XCTestCase {
    private let app = XCUIApplication()

    /// The simulator is an iPad. The test may ask what it drives; the app never does.
    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testReturnedOnTheGiveBackListEndsTheListingAndANewPickupStartsItsClock() async throws {
        let stack = try E2EStack.fromEnvironment()
        let pickups = PickupsStack(stack: stack)
        let seed = try await pickups.seedGiveBack()
        let before = try await pickups.listing(seed.listed.listingId)
        try require(before.status == "active", "the seeded listing is \(before.status), not active")
        try launch(signedInTo: stack)

        // Today says whose items go back, and its one action opens that client's pickups.
        let cardID = "give_back:\(seed.client.pickupId)"
        let card = app.descendants(matching: .any)["today.card.\(cardID)"]
        try require(scroll(to: card), "no Give back card on Today")
        // The card is a container: its words are its children's.
        let whose = card.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", "to Client \(seed.client.number)"),
        ).firstMatch
        try require(whose.exists, "the Give back card does not say whose items go back")
        try shot("today-card")
        let open = app.buttons["today.action.\(cardID)"]
        try require(scroll(to: open), "the Give back card has no action")
        XCTAssertEqual(open.label, "Open Give back list")
        open.tap()
        let title = "Client \(seed.client.number)'s pickups"
        try require(app.navigationBars[title].waitForExistence(timeout: 15), "the client's pickups did not open")

        // The Give back list: both items of the pickup, named by their client codes.
        let listedRow = app.buttons["pickups.item.\(seed.listed.sku)"]
        try require(scroll(to: listedRow), "the listed item is not on the Give back list")
        let listedCode = try XCTUnwrap(seed.listed.clientCode, "the seeded item has no client code")
        try require(listedRow.label.contains(listedCode), listedRow.label)
        try require(!listedRow.label.contains(seed.listed.sku), "the row shows the system code: \(listedRow.label)")
        try shot("give-back")

        // Returned: the seller confirms, the day is recorded, and End listing is under way.
        let returned = app.buttons["pickups.returned.\(seed.listed.sku)"]
        try require(scroll(to: returned), "no Returned button on the listed item")
        returned.tap()
        // The confirmation is a dialog: its button is found once for each of its layers.
        let confirm = app.buttons["pickups.confirmReturn"].firstMatch
        try require(confirm.waitForExistence(timeout: 5), "no confirmation before giving the item back")
        confirm.tap()
        let outcome = app.descendants(matching: .any)["pickups.outcome"]
        try require(scroll(to: outcome, down: true), "nothing said what the return did")
        try require(outcome.label.contains("\(listedCode) returned"), outcome.label)
        try require(outcome.label.contains("eBay listing"), outcome.label)
        try shot("returned")

        // The fake eBay confirms the listing ended, and the item has left the Give back list.
        let ended = try await pickups.waitForListing(seed.listed.listingId, status: "ended")
        try require(ended.status == "ended", "the eBay listing is \(ended.status) (\(ended.label)), not ended")
        try require(returned.waitForNonExistence(timeout: 15), "the returned item is still on the Give back list")
        let unlisted = app.buttons["pickups.returned.\(seed.unlisted.sku)"]
        try require(scroll(to: unlisted), "the other item left the Give back list too")

        try addAPickupToday()
    }

    func testSettingsSaysWhatIsDueBackAndOpensEveryClientsPickups() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await PickupsStack(stack: stack).seedGiveBack()
        try launch(signedInTo: stack)

        if isPad {
            app.buttons["sidebar.settings"].tap()
        } else {
            app.buttons["settings.open"].firstMatch.tap()
        }
        let row = app.buttons["settings.business.pickups"]
        try require(scroll(to: row), "no Pickups row in Settings")
        try require(waitForLabel(of: row, containing: "to give back"), row.label)
        try shot("settings-row")
        row.tap()
        try require(app.navigationBars["Pickups"].waitForExistence(timeout: 10), "the Pickups screen did not open")

        // Every client's Give back list, each row saying whose it is.
        let item = app.buttons["pickups.item.\(seed.unlisted.sku)"]
        try require(scroll(to: item), "the seeded item is not on everyone's Give back list")
        try require(item.label.contains("Client \(seed.client.number)"), item.label)
        try shot("everyone")

        // A pickup opens with its items, where one can be given back on any day.
        let pickup = app.descendants(matching: .any)["pickups.pickup.\(seed.client.pickupId)"]
        try require(scroll(to: pickup), "the seeded pickup has no card")
        pickup.tap()
        let detailItem = app.buttons["pickups.returned.\(seed.unlisted.sku)"]
        try require(scroll(to: detailItem), "the pickup's items do not offer Returned")
        try shot("pickup")
    }

    /// A returned item is not stock (docs/features/pickups.md): it leaves Inventory's Ready to
    /// list, reads "Returned" and its day where it still shows, and Undo puts it back.
    func testAReturnedItemLeavesReadyToListAndSaysReturnedUntilUndone() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await PickupsStack(stack: stack).seedGiveBack()
        try launch(signedInTo: stack)
        let row = app.buttons["inventory.row.\(seed.unlisted.sku)"]

        // Reviewed and never listed: it is ready to list.
        try openTab("Inventory")
        try filterInventory("ready")
        try require(row.waitForExistence(timeout: 15), "the seeded item is not under Ready to list")
        try require(row.label.contains("Ready to list"), row.label)

        // Returned, from the client's Give back list.
        try openTab("Today")
        let cardID = "give_back:\(seed.client.pickupId)"
        let open = app.buttons["today.action.\(cardID)"]
        try require(scroll(to: open), "no Give back card on Today")
        open.tap()
        let title = "Client \(seed.client.number)'s pickups"
        try require(app.navigationBars[title].waitForExistence(timeout: 15), "the client's pickups did not open")
        let returned = app.buttons["pickups.returned.\(seed.unlisted.sku)"]
        try require(scroll(to: returned), "no Returned button on the never-listed item")
        returned.tap()
        // The confirmation is a dialog: its button is found once for each of its layers.
        let confirm = app.buttons["pickups.confirmReturn"].firstMatch
        try require(confirm.waitForExistence(timeout: 5), "no confirmation before giving the item back")
        confirm.tap()
        let undo = app.buttons["pickups.undo"]
        try require(scroll(to: undo, down: true), "nothing said what the return did")

        // It is not stock any more: gone from Ready to list, and "Returned" with its day in All.
        try openTab("Inventory")
        try filterInventory("ready")
        try require(waitForAbsence(of: row), "the returned item is still under Ready to list")
        try shot("returned-not-ready")
        try filterInventory("all")
        try require(row.waitForExistence(timeout: 15), "the returned item is not in All")
        try require(waitForLabel(of: row, containing: "Returned "), row.label)
        try require(!row.label.contains("Ready to list"), row.label)
        try shot("returned-in-inventory")

        // Undone, it is back exactly as it was.
        try openTab("Today")
        try require(scroll(to: undo, down: true), "the return's Undo is gone")
        undo.tap()
        try require(scroll(to: returned), "the item did not come back to the Give back list")
        try openTab("Inventory")
        try filterInventory("ready")
        try require(row.waitForExistence(timeout: 15), "the item is not back under Ready to list")
        try require(waitForLabel(of: row, containing: "Ready to list"), row.label)
    }

    // MARK: Helpers

    /// The tab rail in a narrow window (iPhone), the sidebar in a wide one (iPad).
    private func openTab(_ title: String) throws {
        let rail = app.tabRail.buttons[title]
        if rail.waitForExistence(timeout: 5) {
            rail.tap()
            return
        }
        let sidebar = app.otherElements["sidebar"].buttons[title]
        try require(sidebar.waitForExistence(timeout: 5), "no way to \(title)")
        sidebar.tap()
    }

    /// One of Inventory's quick filters, by its name in `InventoryFilter`. The filters scroll
    /// sideways, so the row is dragged until the filter is on the screen.
    private func filterInventory(_ filter: String) throws {
        let chip = app.buttons["inventory.filter.\(filter)"]
        try require(chip.waitForExistence(timeout: 15), "no \(filter) filter in Inventory")
        let window = app.windows.firstMatch.frame
        // Whether the whole chip is in the window: a chip scrolled out has no point to tap, and
        // asking whether it can be tapped fails the test.
        let isOnScreen = { chip.frame.minX >= window.minX && chip.frame.maxX <= window.maxX }
        for _ in 0 ..< 6 where !isOnScreen() {
            // Dragged in the right half of the window, which is the list's in a wide window too.
            let toTheRight = chip.frame.midX > window.midX
            let near = CGVector(dx: window.width * 0.55, dy: chip.frame.midY)
            let far = CGVector(dx: window.width * 0.85, dy: chip.frame.midY)
            let origin = app.coordinate(withNormalizedOffset: .zero)
            origin.withOffset(toTheRight ? far : near)
                .press(forDuration: 0.05, thenDragTo: origin.withOffset(toTheRight ? near : far))
        }
        try require(isOnScreen(), "the \(filter) filter cannot be reached")
        chip.tap()
    }

    private func waitForAbsence(of element: XCUIElement, timeout: TimeInterval = 15) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    /// A new pickup, made today: its clock starts with 90 days left.
    private func addAPickupToday() throws {
        app.buttons["pickups.new"].tap()
        let save = app.buttons["pickups.new.save"]
        try require(save.waitForExistence(timeout: 10), "the new pickup sheet did not open")
        try shot("new-pickup")
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), "the new pickup was not saved")
        let fresh = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "pickups.pickup.", "90 days left"),
        ).firstMatch
        try require(scroll(to: fresh), "the new pickup does not show 90 days left")
        try require(fresh.label.contains("No items yet"), fresh.label)
        try shot("new-pickup-card")
    }

    private func launch(signedInTo stack: E2EStack) throws {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        try require(app.staticTexts["today.count"].waitForExistence(timeout: 20), "Today did not load")
    }

    /// Swipes until `element` can be tapped: up the screen, or back down it for something above.
    private func scroll(to element: XCUIElement, down: Bool = false, swipes: Int = 12) -> Bool {
        for _ in 0 ..< swipes {
            if element.waitForExistence(timeout: 2), element.isHittable {
                return true
            }
            if down {
                app.swipeDown()
            } else {
                app.swipeUp()
            }
        }
        return element.exists && element.isHittable
    }

    /// Waits until the element's label holds `text`. Not `async`: XCTest's waiter is not for
    /// asynchronous code, and an `async` test calls it through here.
    private func waitForLabel(of element: XCUIElement, containing text: String, timeout: TimeInterval = 15) -> Bool {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS %@", text),
            object: element,
        )
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    /// Saves the screen once it has settled, when the runner asks for screenshots.
    private func shot(_ name: String, settle: TimeInterval = 1.5) throws {
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let directory = URL(filePath: path, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = "\(isPad ? "ipad" : "iphone")-pickups-\(name).png"
        let screenshot = XCUIScreen.main.screenshot()
        try screenshot.pngRepresentation.write(to: directory.appending(path: file))
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = file
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// The stack's control endpoint as the pickups tests seed and read it
/// (`POST /pickups/give-back`, `POST /pickups/listing` in packages/e2e/src/control.ts).
private struct PickupsStack {
    struct Client: Decodable {
        let id: String
        let number: Int
        let pickupId: String
        let pickedUpOn: String
    }

    struct Item: Decodable {
        let id: String
        let sku: String
        let clientCode: String?
    }

    struct ListedItem: Decodable {
        let id: String
        let sku: String
        let clientCode: String?
        let listingId: String
    }

    /// A client's pickup past its 90 days, with one item live on eBay and one never listed.
    struct GiveBack: Decodable {
        let client: Client
        let listed: ListedItem
        let unlisted: Item
    }

    struct Listing: Decodable {
        let status: String
        let label: String
    }

    let stack: E2EStack

    func seedGiveBack() async throws -> GiveBack {
        try await JSONDecoder().decode(GiveBack.self, from: control("pickups/give-back", body: [:]))
    }

    func listing(_ id: String) async throws -> Listing {
        try await JSONDecoder().decode(Listing.self, from: control("pickups/listing", body: ["listingId": id]))
    }

    /// The listing once it is `status`, or as it is when `timeout` runs out.
    func waitForListing(_ id: String, status: String, timeout: TimeInterval = 90) async throws -> Listing {
        let deadline = Date(timeIntervalSinceNow: timeout)
        var current = try await listing(id)
        while current.status != status, Date() < deadline {
            try await Task.sleep(for: .seconds(1))
            current = try await listing(id)
        }
        return current
    }

    private func control(_ path: String, body: [String: Any]) async throws -> Data {
        let base = try XCTUnwrap(stack.controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: path))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        // Seeding lists an item on the fake eBay and waits for its read-back.
        request.timeoutInterval = 300
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200 ..< 300).contains(status), String(bytes: data, encoding: .utf8) ?? "")
        return data
    }
}

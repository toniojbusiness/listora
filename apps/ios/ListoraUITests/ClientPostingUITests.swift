import XCTest

/// "Post all of Client 1's ready items to..." against the local stack with the fake eBay: Inventory
/// filtered to one client, the shortcut into List all for that client and one marketplace, every
/// ready item of the client started, another client's item left alone, and a read-only account
/// refused before anything is sent. The clients are this test's own, with invented names, so no
/// other test's items are posted.
@MainActor
final class ClientPostingUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testPostsAllOfOneClientsReadyItemsToOneSiteAndRefusesAReadOnlyAccount() async throws {
        let stack = try E2EStack.fromEnvironment()
        try await stack.clearEbayFaults()
        let api = PostingAPI(stack: stack)
        let client = try await api.createClient(name: "Posting Roe")
        let other = try await api.createClient(name: "Other Poe")
        let first = try await api.seedReadyItem(clientID: client.id)
        let second = try await api.seedReadyItem(clientID: client.id)
        let others = try await api.seedReadyItem(clientID: other.id)
        // Whatever happens, the next test finds an eBay account Listora may change.
        addTeardownBlock { try? await api.setReadOnly("ebay", false) }
        launch(signedInTo: stack)

        // Inventory filtered to the client: their two items, not the other client's.
        try filter(toClient: client.number)
        try require(row(first.sku).waitForExistence(timeout: 15), "the client's items are not in the list")
        try require(row(second.sku).exists)
        try require(!row(others.sku).exists, "another client's item passed the filter")
        try require(row(first.sku).label.contains("\(client.codeLetters)001"), row(first.sku).label)
        keepScreenshot("Inventory filtered to a client")

        try postBothItemsToEbay(of: client, [first.sku, second.sku], notNaming: others.sku)
        let untouched = try await api.listingCount(itemID: others.id)
        XCTAssertEqual(untouched, 0, "another client's item got a listing")
        let posted = try await api.listingCount(itemID: first.id)
        XCTAssertEqual(posted, 1)

        // eBay made read only: it can't be picked, and says why; nothing is sent.
        try await api.setReadOnly("ebay", true)
        let third = try await api.seedReadyItem(clientID: client.id)
        try findEbayRefusedAsReadOnly()
        let refused = try await api.listingCount(itemID: third.id)
        XCTAssertEqual(refused, 0, "an item got a listing on a read-only account")
    }

    /// A client's own page (the Clients feature's, opened from a wide window's sidebar) shows
    /// their items on the photo wall, with the same shortcut, and a card opens the item.
    func testAClientsOwnPageShowsTheirItemsOnTheWallWithTheShortcut() async throws {
        guard UIDevice.current.userInterfaceIdiom == .pad else {
            throw XCTSkip("Opened from the sidebar, which only a wide window (an iPad's) has.")
        }
        let stack = try E2EStack.fromEnvironment()
        let api = PostingAPI(stack: stack)
        let client = try await api.createClient(name: "Wall Roe")
        let item = try await api.seedReadyItem(clientID: client.id)
        launch(signedInTo: stack)

        let row = app.otherElements["sidebar"].buttons["Client \(client.number)"]
        try require(row.waitForExistence(timeout: 15), "the client is not in the sidebar")
        row.tap()
        try require(app.staticTexts["clientPage.heading"].waitForExistence(timeout: 10), "no client page")
        let card = app.buttons["clientInventory.item.\(item.sku)"]
        try require(card.waitForExistence(timeout: 15), "the client's item has no card")
        let code = "\(client.codeLetters)001"
        try require(card.label.contains(code), card.label)
        XCTAssertTrue(app.otherElements["clientPage.wall"].exists, "the items are not on the wall")
        keepScreenshot("A client's page")

        // The same shortcut as on Inventory, counting this client's one item.
        try require(open.waitForExistence(timeout: 5), "no shortcut on the client's page")
        open.tap()
        try require(ebay.waitForExistence(timeout: 10))
        try require(ebay.label.contains("1 to post"), ebay.label)
        app.buttons["clientPosting.close"].tap()

        // A card opens the item's own screen, named by its code.
        card.tap()
        try require(app.navigationBars[code].waitForExistence(timeout: 10), "the card did not open the item")
    }

    // MARK: Steps

    private var open: XCUIElement {
        app.buttons["clientPosting.open"]
    }

    private var ebay: XCUIElement {
        app.buttons["clientPosting.site.ebay"]
    }

    private var start: XCUIElement {
        app.buttons["clientPosting.start"]
    }

    /// The shortcut: one marketplace, with how many of the client's items would go up; then List
    /// all takes over, with each of the client's items started and the other client's not named.
    private func postBothItemsToEbay(of client: PostingClient, _ skus: [String], notNaming other: String) throws {
        try require(open.waitForExistence(timeout: 5), "no shortcut on a list filtered to a client")
        XCTAssertEqual(open.label, "Post all of Client \(client.number)'s ready items to...")
        open.tap()
        try require(ebay.waitForExistence(timeout: 10))
        try require(ebay.label.contains("2 to post"), ebay.label)
        try require(!start.isEnabled, "nothing is picked until the seller picks")
        keepScreenshot("Where to post")
        ebay.tap()
        try require(waitForLabel(of: start, "Post 2 items to eBay", timeout: 5), start.label)
        start.tap()
        for sku in skus {
            try require(
                waitForLabel(of: outcome(sku, "ebay"), "Listing on eBay started", timeout: 30, contains: true),
                "\(sku): \(outcome(sku, "ebay").label)",
            )
        }
        try require(!outcome(other, "ebay").exists, "another client's item was posted")
        keepScreenshot("Posting results")
        app.buttons["bulk.done"].tap()
    }

    /// The shortcut again, with eBay read only: its row says so and can't be picked.
    private func findEbayRefusedAsReadOnly() throws {
        try require(open.waitForExistence(timeout: 10))
        open.tap()
        try require(ebay.waitForExistence(timeout: 10))
        try require(waitForLabel(of: ebay, "read only", timeout: 10, contains: true), ebay.label)
        try require(!ebay.isEnabled, "a read-only account can be picked")
        try require(!start.isEnabled)
        keepScreenshot("Read only refused")
        app.buttons["clientPosting.close"].tap()
    }

    private func launch(signedInTo stack: E2EStack) {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        // The tab rail in a narrow window (iPhone), the sidebar in a wide one (iPad).
        let rail = app.areaButton("Inventory")
        let sidebar = app.otherElements["sidebar"].buttons["Inventory"]
        if rail.waitForExistence(timeout: 10) {
            rail.tap()
        } else {
            XCTAssertTrue(sidebar.waitForExistence(timeout: 5), "no way to Inventory")
            sidebar.tap()
        }
    }

    /// Picks "Client N" under Whose in Inventory's filter menu. The menu's clients are read with
    /// the list, so the menu is opened again until the client is offered.
    private func filter(toClient number: Int) throws {
        let menu = app.buttons["inventory.filter"]
        try require(menu.waitForExistence(timeout: 15), "no filter menu")
        // Not the sidebar's row of the same name, which a wide window (an iPad's) also has.
        let choice = app.buttons.matching(
            NSPredicate(format: "label == %@ AND NOT (identifier BEGINSWITH %@)", "Client \(number)", "sidebar."),
        ).firstMatch
        for _ in 0 ..< 5 {
            menu.tap()
            if choice.waitForExistence(timeout: 3) {
                choice.tap()
                return
            }
            // Close the menu and let the list finish loading.
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)).tap()
        }
        throw RequirementFailed(description: "Client \(number) is not in the filter menu")
    }

    private func row(_ sku: String) -> XCUIElement {
        app.buttons["inventory.row.\(sku)"]
    }

    private func outcome(_ sku: String, _ marketplace: String) -> XCUIElement {
        app.descendants(matching: .any)["bulk.outcome.\(sku).\(marketplace)"]
    }

    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func waitForLabel(
        of element: XCUIElement,
        _ label: String,
        timeout: TimeInterval,
        contains: Bool = false,
    ) -> Bool {
        let predicate = NSPredicate(format: contains ? "label CONTAINS %@" : "label == %@", label)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }
}

/// The calls this test makes beside the app: its own clients and their items, a connection's
/// Read only setting, and an item's listings as the API reports them.
private struct PostingAPI {
    let stack: E2EStack

    /// A client of this test's own (`createClient`), with letters no other client has.
    func createClient(name: String) async throws -> PostingClient {
        let letters = String((0 ..< 4).map { _ in Character(UnicodeScalar(UInt8.random(in: 65 ... 90))) })
        let data = try await api("POST", "v1/clients", body: ["name": name, "codeLetters": letters], expecting: 201)
        return try JSONDecoder().decode(PostingClient.self, from: data)
    }

    /// A ready-to-list item of the client, with its code (the control endpoint's `POST /items`).
    func seedReadyItem(clientID: String) async throws -> SeededItem {
        let base = try XCTUnwrap(stack.controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: "items"))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(
            withJSONObject: ["owner": ["ownership": "client", "clientId": clientID]],
        )
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(SeededItem.self, from: data)
    }

    /// Turns a connection's Read only on or off (`setConnectionReadOnly`).
    func setReadOnly(_ marketplace: String, _ readOnly: Bool) async throws {
        _ = try await api(
            "PUT",
            "v1/connections/\(marketplace)/read-only",
            body: ["readOnly": readOnly],
            expecting: 200,
        )
    }

    /// How many listings the item has, on any marketplace (`getItem`).
    func listingCount(itemID: String) async throws -> Int {
        let data = try await api("GET", "v1/items/\(itemID)", body: nil, expecting: 200)
        return try JSONDecoder().decode(ItemListings.self, from: data).listings.count
    }

    private func api(
        _ method: String,
        _ path: String,
        body: [String: Any]?,
        expecting status: Int,
    ) async throws -> Data {
        var request = URLRequest(url: stack.apiURL.appending(path: path))
        request.httpMethod = method
        request.setValue("Bearer \(stack.token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        if method == "POST" {
            request.setValue(UUID().uuidString, forHTTPHeaderField: "Idempotency-Key")
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, status, String(bytes: data, encoding: .utf8) ?? "")
        return data
    }
}

/// A client as `createClient` answers.
private struct PostingClient: Decodable {
    let id: String
    let number: Int
    let codeLetters: String
}

/// The listings of an item as `getItem` answers.
private struct ItemListings: Decodable {
    struct Listing: Decodable {
        let id: String
    }

    let listings: [Listing]
}

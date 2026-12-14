import XCTest

/// "Listing for" end to end against the local stack (`make ios-ui-test`, packages/e2e): the seller
/// picks a client once, shoots a bag of three with the fake camera (`BatchFixtures`), and the three
/// items take that client's next codes in haul order: on the batch, in the review, and on the
/// server, in the client's pickup. Then their own item, which gets no code.
///
/// The clients are the stack's two invented ones (`POST /clients`: Jane Roe, JR, and Sam Poe, SP).
@MainActor
final class ClientBagUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testABagShotForAClientGetsTheClientsNextCodesInHaulOrder() async throws {
        let stack = try E2EStack.fromEnvironment()
        let jane = try await janeRoe(in: stack)
        let expected = try (0 ..< 3).map { try jane.code(after: $0) }
        try launch(signedInTo: stack, photos: "BatchFixtures", environmentKey: "LISTORA_FAKE_CAMERA")

        // Adding waits for the choice: a client's bag is never the seller's own by default.
        app.segmentedControls["addItem.mode"].buttons["Batch"].tap()
        let bar = app.buttons["addItem.listingFor"]
        try require(bar.waitForExistence(timeout: 20), "the Listing for bar never appeared")
        try require(waitForLabel(of: bar, containing: "Choose who these are for"), bar.label)
        try require(!app.buttons["addItem.shootBatch"].isEnabled, "Shoot a batch must wait for the choice")
        try chooseClient(number: jane.number)
        try require(waitForLabel(of: bar, containing: "Client \(jane.number)"), bar.label)
        try require(bar.label.contains("Jane Roe"), bar.label)
        try require(bar.label.contains("Picked up"), "the bag's pickup is chosen with the client: \(bar.label)")
        keepScreenshot("Listing for a client")

        try shootTheBag()
        try checkTheGrouping()
        try waitForTheCodes(expected)
        try reviewEveryItem(expected)

        // The server has the three items as the client's, in the pickup, with consecutive codes.
        let items = try await stack.items(ofClient: jane.id).filter { expected.contains($0.clientCode ?? "") }
        try require(items.count == 3, "the server has \(items.count) of the bag's items")
        for item in items {
            XCTAssertEqual(item.ownership, "client", item.clientCode ?? "")
            XCTAssertEqual(item.client?.id, jane.id, item.clientCode ?? "")
            XCTAssertEqual(item.pickup?.id, jane.pickupId, item.clientCode ?? "")
            XCTAssertEqual(item.status, "ready", item.clientCode ?? "")
        }
        XCTAssertEqual(Set(items.compactMap(\.clientCode)), Set(expected))
    }

    func testTheSellersOwnItemGetsNoCodeAndTheChoiceIsKeptAfterARelaunch() async throws {
        let stack = try E2EStack.fromEnvironment()
        let jane = try await janeRoe(in: stack)
        try launch(signedInTo: stack, photos: "Fixtures", environmentKey: "LISTORA_FIXTURE_PHOTOS")

        let bar = app.buttons["addItem.listingFor"]
        try require(bar.waitForExistence(timeout: 20), "the Listing for bar never appeared")
        bar.tap()
        let own = app.buttons["listingFor.own"]
        try require(own.waitForExistence(timeout: 10), "the choice never opened")
        own.tap()
        app.buttons["listingFor.done"].tap()
        try require(waitForLabel(of: bar, containing: "My own"), bar.label)

        // An imported item is the seller's own: no client, no code, nothing on the way.
        app.buttons["addItem.importPhotos"].tap()
        let owner = app.descendants(matching: .any)["listingFor.owner"]
        try require(owner.waitForExistence(timeout: 20), "the draft never showed whose it is")
        try require(owner.label.contains("My own"), "the draft is not the seller's own: \(owner.label)")
        XCTAssertFalse(app.descendants(matching: .any)["draft.codeOnTheWay"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["draft.code"].exists)
        let summary = app.descendants(matching: .any)["draft.uploadSummary"]
        try require(waitForLabel(of: summary, containing: "Saved to Listora", timeout: 60), summary.label)
        keepScreenshot("My own draft")

        // Switching to a client, then a relaunch: the choice is still the client.
        // The draft's item is in Listora, so its screen is titled "Draft".
        try require(app.goBack(from: "Draft"), "could not go back to Add Item")
        try chooseClient(number: jane.number)
        try require(waitForLabel(of: bar, containing: "Client \(jane.number)"), bar.label)
        app.terminate()
        app.launchEnvironment["LISTORA_RESET_LOCAL_DATA"] = nil
        app.launchQuietly()
        try openAdd()
        try require(bar.waitForExistence(timeout: 20), "the Listing for bar never came back")
        try require(waitForLabel(of: bar, containing: "Client \(jane.number)"), bar.label)
        // The draft made before is still the seller's own.
        try require(app.buttons["draft.row"].firstMatch.waitForExistence(timeout: 10), "the draft is gone")
        XCTAssertTrue(app.buttons["draft.row"].firstMatch.label.contains("My own"))
        keepScreenshot("Listing for, after a relaunch")
    }

    // MARK: Steps

    private func launch(signedInTo stack: E2EStack, photos: String, environmentKey: String) throws {
        let folder = try XCTUnwrap(Bundle(for: Self.self).url(forResource: photos, withExtension: nil))
        app.launchEnvironment = [
            environmentKey: folder.path(percentEncoded: false),
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        try openAdd()
    }

    /// Opens Add Item: the tab rail's button on an iPhone, the sidebar's row in an iPad's wide
    /// window. The test may ask what it drives; the app never does.
    private func openAdd() throws {
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let add = isPad ? app.otherElements["sidebar"].buttons["Add"] : app.tabRail.buttons["Add"]
        try require(add.waitForExistence(timeout: 15), "the app never showed Add")
        add.tap()
    }

    /// Opens the choice, picks the client, and takes their newest pickup, which is chosen with
    /// them.
    private func chooseClient(number: Int) throws {
        app.buttons["addItem.listingFor"].tap()
        let client = app.buttons["listingFor.client.\(number)"]
        try require(client.waitForExistence(timeout: 15), "Client \(number) is not offered")
        client.tap()
        let pickup = app.buttons["listingFor.pickup.0"]
        try require(pickup.waitForExistence(timeout: 15), "the client's pickup is not offered")
        let done = app.buttons["listingFor.done"]
        try require(waitUntilEnabled(done, timeout: 15), "the choice never finished reading the pickups")
        try require(pickup.isSelected, "the newest pickup is not chosen with the client")
        keepScreenshot("Listing for: the choice")
        done.tap()
    }

    /// Nine photos in one go: the camera counts the items as it sees them.
    private func shootTheBag() throws {
        let shoot = app.buttons["addItem.shootBatch"]
        try require(waitUntilEnabled(shoot), "Shoot a batch stayed off after the choice")
        shoot.tap()
        let shutter = app.buttons["camera.shutter"]
        try require(shutter.waitForExistence(timeout: 10), "the batch camera never opened")
        // The camera says whose bag it is the whole time.
        let owner = app.descendants(matching: .any)["camera.owner"]
        try require(owner.exists && owner.label.contains("Jane Roe"), "the camera does not say whose bag it is")
        keepScreenshot("A client's bag: camera")
        for _ in 0 ..< 9 {
            try require(waitUntilEnabled(shutter), "the shutter stayed off")
            shutter.tap()
        }
        let done = app.buttons["batchCamera.done"]
        try require(waitForLabel(of: done, containing: "Done (3 items)", timeout: 15), done.label)
        done.tap()
    }

    /// Three stacks of three photos, under the client they are for; any close call is answered.
    private func checkTheGrouping() throws {
        let summary = app.staticTexts["batchGrouping.summary"]
        try require(summary.waitForExistence(timeout: 20), "the grouping never appeared")
        try require(summary.label == "3 items from 9 photos", summary.label)
        let owner = app.descendants(matching: .any)["listingFor.owner"]
        try require(owner.exists && owner.label.contains("Jane Roe"), "the bag does not say whose it is")
        keepScreenshot("A client's bag: grouping")
        let confirm = app.buttons["batchGrouping.confirm"]
        for index in 1 ..< 3 where app.buttons["batchGrouping.keepApart.\(index)"].exists {
            let keepApart = app.buttons["batchGrouping.keepApart.\(index)"]
            keepApart.scrollClear(of: confirm, in: app)
            keepApart.tap()
        }
        try require(confirm.label == "Create 3 items", confirm.label)
        confirm.tap()
    }

    /// The batch names each item by the code the server gave it, in haul order, and every item
    /// gets analyzed.
    private func waitForTheCodes(_ expected: [String]) throws {
        try require(app.staticTexts["batch.summary"].waitForExistence(timeout: 10), "the batch never appeared")
        for (index, code) in expected.enumerated() {
            let title = app.staticTexts["batch.item.title.\(index)"]
            try require(title.waitForExistence(timeout: 30), "item \(index + 1) has no row")
            try require(
                waitForLabel(of: title, containing: code, timeout: 60),
                "item \(index + 1) is \(title.label), not \(code)",
            )
            let status = app.descendants(matching: .any)["batch.item.status.\(index)"]
            try require(
                waitForLabel(of: status, containing: "Ready to review", timeout: 180),
                "item \(index + 1) never got analyzed: \(status.label)",
            )
        }
        keepScreenshot("A client's bag: codes")
    }

    /// Each page of the review shows the client and the item's code; one tap saves each.
    private func reviewEveryItem(_ expected: [String]) throws {
        let review = app.buttons["batch.review"]
        try require(waitForLabel(of: review, containing: "Review 3 items"), review.label)
        review.tap()
        try require(app.buttons["batchReview.approve.1"].waitForExistence(timeout: 60), "the review never appeared")
        app.buttons["keypad.1"].tap()
        app.buttons["keypad.2"].tap()
        let haul = app.buttons["batchReview.haulCost.1"]
        try require(haul.waitForExistence(timeout: 5), "the haul's cost is not offered")
        haul.tap()
        for (index, code) in expected.enumerated() {
            let number = index + 1
            let tag = app.descendants(matching: .any)["batchReview.code.\(number)"]
            try require(tag.waitForExistence(timeout: 60), "item \(number) shows no code")
            try require(tag.label == code, "item \(number) is \(tag.label), not \(code)")
            if number == 1 {
                keepScreenshot("A client's bag: review")
            }
            let approve = app.buttons["batchReview.approve.\(number)"]
            try require(waitForLabel(of: approve, containing: "Approve at", timeout: 60), approve.label)
            try require(waitUntilEnabled(approve), "item \(number) cannot be approved")
            approve.tap()
        }
        let saved = app.staticTexts["batchSummary.saved"]
        try require(saved.waitForExistence(timeout: 30), "the summary never appeared")
        try require(saved.label == "3 of 3 saved", saved.label)
        keepScreenshot("A client's bag: saved")
        app.buttons["batchSummary.done"].tap()
    }

    // MARK: Helpers

    /// The stack's Jane Roe, with the pickup the seed gave her and the code her next item takes.
    private func janeRoe(in stack: E2EStack) async throws -> SeededBagClient {
        let seeded = try await stack.seedBagClients()
        let seed = try XCTUnwrap(seeded.first { $0.codeLetters == "JR" }, "the stack seeded no JR client")
        let next = try await stack.nextCode(ofClient: seed.id)
        return SeededBagClient(id: seed.id, number: seed.number, pickupId: seed.pickupId, nextCode: next)
    }

    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func waitForLabel(of element: XCUIElement, containing text: String, timeout: TimeInterval = 10) -> Bool {
        let predicate = NSPredicate(format: "label CONTAINS %@", text)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    private func waitUntilEnabled(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "isEnabled == true"),
            object: element,
        )
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }
}

/// A client the stack seeded, as this test needs them.
private struct SeededBagClient {
    let id: String
    let number: Int
    let pickupId: String
    /// The code the client's next item takes, such as `JR001`.
    let nextCode: String

    /// The code `offset` items after the next one: the letters, then the number, three digits at
    /// least.
    func code(after offset: Int) throws -> String {
        let letters = nextCode.prefix { $0.isLetter }
        let number = try XCTUnwrap(Int(nextCode.dropFirst(letters.count)), "not a code: \(nextCode)")
        return letters + String(format: "%03d", number + offset)
    }
}

/// The parts of the contract's `ItemSummary` this test checks.
private struct BagItem: Decodable {
    struct Reference: Decodable {
        let id: String
    }

    let status: String
    let ownership: String?
    let clientCode: String?
    let client: Reference?
    let pickup: Reference?
}

/// The parts of the contract's `ClientList` this test checks.
private struct ClientCodes: Decodable {
    struct Client: Decodable {
        let id: String
        let nextCode: String
    }

    let data: [Client]
}

/// What the control endpoint's `POST /clients` answers for each client.
private struct SeededClientAnswer: Decodable {
    let id: String
    let number: Int
    let codeLetters: String
    let pickupId: String
}

extension E2EStack {
    /// The stack's two invented clients, each with a pickup of today (`POST /clients` on the
    /// control endpoint; asking again answers with the same clients).
    fileprivate func seedBagClients() async throws -> [SeededClientAnswer] {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: "clients"))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: [String: Any]())
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode([SeededClientAnswer].self, from: data)
    }

    /// The code the client's next item takes (`listClients`).
    fileprivate func nextCode(ofClient id: String) async throws -> String {
        let clients = try await get("v1/clients", as: ClientCodes.self)
        return try XCTUnwrap(clients.data.first { $0.id == id }?.nextCode, "the client is gone")
    }

    /// The client's items as the API lists them (`listItems` with `clientId`).
    fileprivate func items(ofClient id: String) async throws -> [BagItem] {
        struct Items: Decodable {
            let data: [BagItem]
        }
        return try await get("v1/items?clientId=\(id)&limit=100", as: Items.self).data
    }

    private func get<Body: Decodable>(_ path: String, as _: Body.Type) async throws -> Body {
        let url = try XCTUnwrap(URL(string: path, relativeTo: apiURL))
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(Body.self, from: data)
    }
}

import XCTest

/// The add flow's ways out of a misfiled bag, end to end against the local stack (`make
/// ios-ui-test`, packages/e2e; docs/features/batch.md, "Listing for"): a new pickup started right
/// where the seller picks who the bag is for, and an item moved to the seller's own from its
/// review, through the sheet a client's page opens.
///
/// The client is invented and made for the test, so nobody else's pickups change.
@MainActor
final class ClientPickupMoveUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testANewPickupStartsFromTheChoiceAndTheReviewMovesTheItemToMyOwn() async throws {
        let stack = try E2EStack.fromEnvironment()
        let api = ClientsAPI(stack: stack)
        let taken = try await Set(api.clients().map(\.codeLetters))
        let client = try await api.createClient(name: "Wren Vale", letters: ClientsAPI.freeLetters(avoiding: taken))
        let label = "Client \(client.number)"
        try launch(signedInTo: stack)

        try startAPickupToday(for: client.number)
        let started = try await stack.pickups(ofClient: client.id)
        try require(started.count == 1, "the client has \(started.count) pickups")

        // An item added for them is theirs, in that pickup.
        app.buttons["addItem.importPhotos"].tap()
        let summary = app.descendants(matching: .any)["draft.uploadSummary"]
        try require(waitForLabel(of: summary, containing: "Saved to Listora", timeout: 60), summary.label)
        let inPickup = try await stack.pickups(ofClient: client.id)
        try require(inPickup.first?.itemCount == 1, "the item is not in the pickup")

        try moveTheItemToMyOwnFromItsReview(label)
        let after = try await stack.pickups(ofClient: client.id)
        try require(after.first?.itemCount == 0, "the item is still in the client's pickup")
    }

    // MARK: Steps

    /// The client has no pickup yet: the choice starts one today, and chooses it.
    private func startAPickupToday(for number: Int) throws {
        let bar = app.buttons["addItem.listingFor"]
        try require(bar.waitForExistence(timeout: 20), "the Listing for bar never appeared")
        bar.tap()
        let row = app.buttons["listingFor.client.\(number)"]
        try require(scroll(to: row), "Client \(number) is not offered")
        row.tap()
        let newPickup = app.buttons["listingFor.newPickup"]
        try require(scroll(to: newPickup), "New pickup today is not offered")
        try require(waitUntilEnabled(newPickup), "New pickup today stayed off")
        newPickup.tap()
        let today = "Picked up \(Date().formatted(.dateTime.month(.abbreviated).day()))"
        let pickup = app.buttons["listingFor.pickup.0"]
        try require(pickup.waitForExistence(timeout: 20), "the new pickup never showed")
        try require(pickup.label.contains(today), "the pickup is \(pickup.label), not \(today)")
        try require(pickup.isSelected, "the new pickup is not chosen")
        try require(newPickup.waitForNonExistence(timeout: 5), "a second pickup is offered for today")
        keepScreenshot("Listing for: a new pickup")
        let done = app.buttons["listingFor.done"]
        try require(waitUntilEnabled(done), "the choice stayed busy")
        done.tap()
        try require(waitForLabel(of: bar, containing: today), bar.label)
        try require(bar.label.contains("Client \(number)"), bar.label)
    }

    /// The draft's review says whose the item is, and moves it through the clients' own sheet;
    /// back on the review the item is the seller's own.
    private func moveTheItemToMyOwnFromItsReview(_ label: String) throws {
        let review = app.buttons["draft.review"]
        try require(scroll(to: review), "the draft offers no review")
        review.tap()
        try require(app.buttons["review.continue"].waitForExistence(timeout: 180), "the review never appeared")
        let tag = app.descendants(matching: .any)["review.client"]
        try require(tag.waitForExistence(timeout: 10) && tag.label == label, "the review does not say \(label)")
        let move = app.buttons["review.move"]
        try require(scroll(to: move), "the review offers no move")
        keepScreenshot("Review: a client's item")
        move.tap()
        let owner = app.staticTexts["clients.item.owner"]
        try require(owner.waitForExistence(timeout: 10), "the review did not open the item sheet")
        try require(owner.label.hasPrefix(label), owner.label)
        app.buttons["clients.item.move"].tap()
        let own = app.buttons["clients.move.own"]
        try require(scroll(to: own), "My own is not offered as a destination")
        own.tap()
        app.buttons["clients.move.confirm"].tap()
        // The move takes the item's code away, so it asks first.
        try require(app.confirmRemoval("clients.move.confirmCodes"), "the move did not ask about the code")
        try require(own.waitForNonExistence(timeout: 15), "the move did not finish")
        try require(owner.label == "My own", owner.label)
        app.buttons["clients.item.done"].tap()
        let mine = app.descendants(matching: .any)["review.owner"]
        try require(mine.waitForExistence(timeout: 15), "the review never showed the new owner")
        try require(mine.label == "My own", mine.label)
        try require(!tag.exists, "the review still names the client")
        keepScreenshot("Review: moved to My own")
    }

    private func launch(signedInTo stack: E2EStack) throws {
        let folder = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Fixtures", withExtension: nil))
        app.launchEnvironment = [
            "LISTORA_FIXTURE_PHOTOS": folder.path(percentEncoded: false),
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        // Add Item: the tab rail's button on an iPhone, the sidebar's row in an iPad's wide window.
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let add = isPad ? app.otherElements["sidebar"].buttons["Add"] : app.areaButton("Add")
        try require(add.waitForExistence(timeout: 15), "the app never showed Add")
        add.tap()
    }

    /// Brings `element` on screen, scrolling the front sheet or screen up to find it.
    private func scroll(to element: XCUIElement, attempts: Int = 6) -> Bool {
        guard element.waitForExistence(timeout: 15) else { return false }
        for _ in 0 ..< attempts where !element.isHittable {
            app.swipeUp()
        }
        return element.isHittable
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

    private func waitUntilEnabled(_ element: XCUIElement, timeout: TimeInterval = 15) -> Bool {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "isEnabled == true"),
            object: element,
        )
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }
}

/// The parts of the contract's `ClientPickup` this test checks.
private struct StartedPickup: Decodable {
    let id: String
    let pickedUpOn: String
    let itemCount: Int
}

extension E2EStack {
    /// The client's pickups, the newest day first (`listClientPickups`).
    fileprivate func pickups(ofClient id: String) async throws -> [StartedPickup] {
        struct Pickups: Decodable {
            let data: [StartedPickup]
        }
        let url = try XCTUnwrap(URL(string: "v1/clients/\(id)/pickups", relativeTo: apiURL))
        var request = URLRequest(url: url)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(Pickups.self, from: data).data
    }
}

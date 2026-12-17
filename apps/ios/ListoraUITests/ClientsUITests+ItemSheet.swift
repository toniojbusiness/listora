import XCTest

/// A client's page against the local stack (docs/features/clients.md, Screens): a card opens the
/// item sheet, where the item moves to the seller's own and leaves the page, and pulling the page
/// down reads its items again. Every client and item is invented, and made for the test.
extension ClientsUITests {
    func testACardOpensTheItemSheetTheItemMovesToMyOwnAndPullingDownReloads() async throws {
        let stack = try E2EStack.fromEnvironment()
        let api = ClientsAPI(stack: stack)
        let taken = try await Set(api.clients().map(\.codeLetters))
        let client = try await api.createClient(name: "Nora Quill", letters: ClientsAPI.freeLetters(avoiding: taken))
        let letters = client.codeLetters
        let kept = try await stack.seedReadyItem()
        let moved = try await stack.seedReadyItem()
        try await api.move([kept.id, moved.id], toClient: client.id)
        try launch(signedInTo: stack)

        // The client's page shows both items; a card opens the item sheet, not the item screen.
        try open("Client \(client.number)")
        let keptCard = app.buttons["clientInventory.item.\(kept.sku)"]
        let movedCard = app.buttons["clientInventory.item.\(moved.sku)"]
        try require(scroll(to: movedCard), "the client's item has no card")
        movedCard.tap()
        let owner = app.staticTexts["clients.item.owner"]
        try require(owner.waitForExistence(timeout: 10), "the card did not open the item sheet")
        XCTAssertEqual(owner.label, "Client \(client.number) - Nora Quill - \(letters)")
        XCTAssertTrue(app.navigationBars["\(letters)002"].exists, "the sheet is not headed by the item's code")
        XCTAssertTrue(app.buttons["clients.item.open"].exists, "the sheet has no way on to the item screen")
        try shot("item-sheet")

        // Moved to My own, the sheet says so, and the item is gone from the client's page.
        app.buttons["clients.item.move"].tap()
        let own = app.buttons["clients.move.own"]
        try require(scroll(to: own), "My own is not offered as a destination")
        own.tap()
        app.buttons["clients.move.confirm"].tap()
        // The move takes the item's code away, so it asks first.
        try require(app.confirmRemoval("clients.move.confirmCodes"), "the move did not ask about the code")
        try require(own.waitForNonExistence(timeout: 15), "the move did not finish")
        XCTAssertEqual(owner.label, "My own")
        app.buttons["clients.item.done"].tap()
        try require(movedCard.waitForNonExistence(timeout: 15), "the moved item stayed on the client's page")
        try require(keptCard.waitForExistence(timeout: 10), "the item that was not moved left the page")
        let ownership = try await api.item(id: moved.id).ownership
        XCTAssertEqual(ownership, "own")

        // An item given to the client elsewhere shows once the page is pulled down.
        let late = try await stack.seedReadyItem()
        try await api.move([late.id], toClient: client.id)
        let lateCard = app.buttons["clientInventory.item.\(late.sku)"]
        XCTAssertFalse(lateCard.exists)
        let heading = app.staticTexts["clientPage.heading"]
        try require(scroll(toTop: heading), "the page's head is out of reach")
        heading.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: heading.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 12)))
        try require(lateCard.waitForExistence(timeout: 15), "pulling the page down did not reload its items")
        try shot("client-page-reloaded")
    }

    /// Swipes down until `element`, near the top of the page, can be touched.
    private func scroll(toTop element: XCUIElement, swipes: Int = 6) -> Bool {
        for _ in 0 ..< swipes where !(element.exists && element.isHittable) {
            app.swipeDown()
        }
        return element.exists && element.isHittable
    }
}

extension ClientsAPI {
    /// Gives items to a client, each taking the client's next code in the order named.
    func move(_ itemIDs: [String], toClient clientID: String) async throws {
        let body = try JSONSerialization.data(withJSONObject: [
            "itemIds": itemIDs,
            "owner": ["ownership": "client", "clientId": clientID],
            "assignCodes": true,
        ])
        _ = try await send("POST", "v1/item-owners", body: body, expecting: 200)
    }
}

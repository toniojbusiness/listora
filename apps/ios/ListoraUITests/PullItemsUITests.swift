import XCTest

/// Pulling before packing (docs/features/pack-check.md, "Pulling"), against the local stack:
/// Pack orders > Pull items lists the sold items still on the shelf; a scanned sticker is
/// answered at once ("... Ready to pack."), put back with one tap, and pulled again; a typed code
/// pulls the other; then Pack orders shows the order ready, and packing it asks for the shipping
/// label only. The scanner "reads" the scripted codes (`LISTORA_SCANNED_CODES`), since the
/// simulator has no camera.
@MainActor
final class PullItemsUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testAScannedStickerMarksItsOrderReadyAndPackingThenNeedsOnlyTheLabel() async throws {
        let stack = try E2EStack.fromEnvironment()
        let orders = try await stack.seedPackOrders()
        let tee = try XCTUnwrap(orders.first)
        let dress = try XCTUnwrap(orders.last)
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
            // The tee's sticker, a bin's sticker, the tee's sticker again, then the tee's label.
            "LISTORA_SCANNED_CODES": [
                "LISTORA:\(tee.sku)", "LISTORA-BIN:B-12", "LISTORA:\(tee.sku)",
                "]C142094107\u{1d}\(tee.trackingNumber)",
            ].joined(separator: "|"),
        ]
        app.launchQuietly()
        try openPullItems()
        try pullTheTeeAndPutItBack(tee)
        try pullBothAndSeeTheListEmptyOfThem(tee: tee, dress: dress)
        try packTheTeeWithItsLabelAlone(tee)
    }

    /// Sales > Pack orders > Pull items.
    private func openPullItems() throws {
        let sales = app.areaButton("Sales")
        XCTAssertTrue(sales.waitForExistence(timeout: 10))
        sales.tap()
        let packOrders = app.buttons["sales.packOrders"]
        XCTAssertTrue(packOrders.waitForExistence(timeout: 15), "no Pack orders entry")
        packOrders.tap()
        let gotIt = app.buttons["packCheck.explainer.done"]
        XCTAssertTrue(gotIt.waitForExistence(timeout: 10), "no How Pack check works")
        gotIt.tap()
        let pullItems = app.buttons["pack.pullItems"]
        XCTAssertTrue(pullItems.waitForExistence(timeout: 15), "no Pull items on Pack orders")
        keepScreenshot("Pull - Pack orders")
        pullItems.tap()
    }

    /// Both items are to pull; the tee's sticker says it sold and is ready to pack; a bin's
    /// sticker is said to be one; Put it back makes the tee to pull again.
    private func pullTheTeeAndPutItBack(_ tee: PackOrderSeed) throws {
        let teeRow = app.descendants(matching: .any)["pull.row.\(tee.sku)"]
        XCTAssertTrue(app.scroll(to: teeRow), "the tee is not to pull")
        XCTAssertTrue(teeRow.label.contains("Shaka Wear Heavyweight Tee"), teeRow.label)
        XCTAssertTrue(teeRow.label.contains("Sold on eBay on"), teeRow.label)
        keepScreenshot("Pull - to pull")

        scan()
        let pulled = app.descendants(matching: .any)["pull.answer.pulled"]
        XCTAssertTrue(pulled.waitForExistence(timeout: 10), "the scan did not pull the tee")
        let headline = app.staticTexts["pull.headline"]
        XCTAssertTrue(headline.label.hasPrefix("Sold on eBay on"), headline.label)
        XCTAssertTrue(headline.label.hasSuffix("Ready to pack."), headline.label)
        XCTAssertTrue(app.buttons["pull.putBack"].exists, "no Put it back under a pull")
        XCTAssertTrue(teeRow.waitForNonExistence(timeout: 10), "the tee is still to pull")
        keepScreenshot("Pull - ready to pack")

        // A bin's sticker is no item's.
        scan()
        XCTAssertTrue(app.descendants(matching: .any)["pull.answer.bin_sticker"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["pull.putBack"].exists)

        // The tee's sticker again: pulled already, and Put it back.
        scan()
        let already = app.descendants(matching: .any)["pull.answer.already_pulled"]
        XCTAssertTrue(already.waitForExistence(timeout: 10), "the second scan did not say already pulled")
        app.buttons["pull.putBack"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["pull.answer.put_back"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.scroll(to: teeRow), "the tee is not to pull again")
        keepScreenshot("Pull - put back")
    }

    /// The codes typed as she reads them: the tee's and the dress's system codes stand in for
    /// a typed code here, as the seeded items have none of a client's.
    private func pullBothAndSeeTheListEmptyOfThem(tee: PackOrderSeed, dress: PackOrderSeed) throws {
        for order in [tee, dress] {
            let typed = app.textFields["pull.typed"]
            XCTAssertTrue(app.scroll(to: typed, down: true), "no field to type a code")
            typed.tap()
            typed.typeText(order.sku.lowercased())
            app.buttons["pull.useTyped"].tap()
            XCTAssertTrue(
                app.descendants(matching: .any)["pull.answer.pulled"].waitForExistence(timeout: 10),
                "the typed code did not pull \(order.sku)",
            )
            XCTAssertTrue(
                app.descendants(matching: .any)["pull.row.\(order.sku)"].waitForNonExistence(timeout: 10),
                "\(order.sku) is still to pull",
            )
        }
    }

    /// Back on Pack orders the tee's order is ready, and its session asks for the label only.
    private func packTheTeeWithItsLabelAlone(_ tee: PackOrderSeed) throws {
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let card = app.buttons["pack.order.\(tee.sku)"]
        XCTAssertTrue(app.scroll(to: card), "no card for the tee")
        let ready = NSPredicate(format: "label CONTAINS %@", "Ready to pack")
        expectation(for: ready, evaluatedWith: card)
        waitForExpectations(timeout: 15)
        XCTAssertTrue(app.descendants(matching: .any)["pack.readyFilter"].exists, "no way to see the ready orders")
        keepScreenshot("Pull - order ready to pack")
        card.tap()

        // No sticker is asked for: the pull is the item's match.
        XCTAssertTrue(app.descendants(matching: .any)["pack.pulled"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["pack.scanSticker"].exists, "the session still asks for the sticker")
        keepScreenshot("Pull - packing a ready order")
        let scanLabel = app.buttons["pack.scanLabel"]
        XCTAssertTrue(scanLabel.waitForExistence(timeout: 10))
        scanLabel.tap()
        scan()
        let match = app.descendants(matching: .any)["pack.verdict.match"]
        XCTAssertTrue(match.waitForExistence(timeout: 10), "the label did not match")
        XCTAssertTrue(match.label.contains("you pulled its item from the shelf for it"), match.label)
        XCTAssertFalse(app.buttons["pack.scanStickerToo"].exists)
        app.buttons["pack.packed"].tap()
        let packed = app.descendants(matching: .any)["pack.packedBanner"]
        XCTAssertTrue(packed.waitForExistence(timeout: 10))
        XCTAssertTrue(packed.label.contains("you pulled what is in it"), packed.label)
        keepScreenshot("Pull - packed by the pull")
    }

    /// "Scans" the next scripted code.
    private func scan() {
        let scan = app.buttons["scanner.scan"]
        XCTAssertTrue(app.scroll(to: scan, down: true), "no scanner")
        scan.tap()
    }

    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

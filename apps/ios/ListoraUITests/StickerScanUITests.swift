import XCTest

/// Scan a sticker (docs/features/pack-check.md) against the local stack: the button at the top of
/// Today and Inventory opens the scanner, which says once what the sticker is for; a shipping
/// label is told apart from a Listora sticker, with what it read; an item's sticker opens the
/// item, whether it was printed before the link or since; and the link itself, as the iPad's own
/// Camera hands it to the app, opens the item too. The scanner "reads" the scripted codes
/// (`LISTORA_SCANNED_CODES`), since the simulator has no camera.
@MainActor
final class StickerScanUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testScanAStickerOpensTheItemAndSaysWhatIsNotASticker() async throws {
        let stack = try E2EStack.fromEnvironment()
        let item = try await stack.seedReadyItem()
        let label = "9400111899223197428490"
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
            "LISTORA_SCANNED_CODES": [label, "LISTORA:\(item.sku)", "listora://item/\(item.sku)"]
                .joined(separator: "|"),
        ]
        app.launchQuietly()

        // Today has the button; the first time, the scanner says what the sticker is for.
        try require(app.buttons["stickerScan.open"].waitForExistence(timeout: 15), "Today has no Scan a sticker")
        keepScreenshot("Scan a sticker - on Today")
        let scan = try openScanner()
        let purpose = app.descendants(matching: .any)["stickerScan.purpose"]
        try require(purpose.waitForExistence(timeout: 10), "the scanner does not say what the sticker is for")
        XCTAssertTrue(purpose.label.contains("The sticker goes on the item's bag."), purpose.label)
        keepScreenshot("Scan a sticker - first time")
        app.buttons["stickerScan.gotIt"].tap()
        try require(purpose.waitForNonExistence(timeout: 10), "Got it did not close the note")

        // A shipping label is not a Listora sticker, and the scanner says what it read.
        scan.tap()
        let notSticker = app.staticTexts["That is not a Listora sticker"]
        try require(notSticker.waitForExistence(timeout: 10), "a shipping label was not told apart")
        XCTAssertTrue(
            app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", label)).firstMatch.exists,
            "the scanner does not say what it read",
        )
        keepScreenshot("Scan a sticker - not a Listora sticker")
        app.buttons["Scan another sticker"].tap()

        // A sticker printed before the link opens its item, and Back is the scanner again.
        try require(scan.waitForExistence(timeout: 10), "Scan another sticker did not show the scanner")
        scan.tap()
        let title = app.staticTexts["item.title"]
        try require(title.waitForExistence(timeout: 20), "the sticker did not open its item")
        keepScreenshot("Scan a sticker - the item")
        try require(app.goBack(from: "Item"), "Back did not leave the item")

        // A sticker printed since, which holds the link, opens the same item.
        try require(scan.waitForExistence(timeout: 10), "Back did not show the scanner")
        XCTAssertFalse(purpose.exists, "what the sticker is for showed a second time")
        scan.tap()
        try require(title.waitForExistence(timeout: 20), "the link's sticker did not open its item")
        // Done on the item closes the scanner.
        app.buttons["stickerScan.done"].tap()
        try require(title.waitForNonExistence(timeout: 10), "Done did not close the scanner")

        try openFromInventoryAndByTheLink(item)
    }

    /// Inventory has the button too, beside its search; and the link as the Camera hands it to
    /// the app opens the item, with no scan in the app.
    private func openFromInventoryAndByTheLink(_ item: SeededItem) throws {
        app.areaButton("Inventory").tap()
        try require(app.buttons["inventory.row.\(item.sku)"].waitForExistence(timeout: 15), "Inventory did not load")
        keepScreenshot("Scan a sticker - on Inventory")
        _ = try openScanner()
        keepScreenshot("Scan a sticker - from Inventory")
        app.buttons["stickerScan.close"].tap()
        try require(app.buttons["scanner.scan"].waitForNonExistence(timeout: 10), "Close did not close the scanner")

        try app.open(XCTUnwrap(URL(string: "listora://item/\(item.sku)")))
        try require(app.staticTexts["item.title"].waitForExistence(timeout: 20), "the link did not open its item")
        keepScreenshot("Scan a sticker - opened by the link")
    }

    /// Taps Scan a sticker and answers the scanner's Scan button.
    private func openScanner() throws -> XCUIElement {
        let open = app.buttons["stickerScan.open"]
        try require(open.waitForExistence(timeout: 15), "the screen has no Scan a sticker button")
        XCTAssertEqual(open.label, "Scan a sticker")
        open.tap()
        let scan = app.buttons["scanner.scan"]
        try require(scan.waitForExistence(timeout: 10), "Scan a sticker did not open the scanner")
        return scan
    }

    /// Keeps a screenshot in the result bundle, passing or not, for reviewing the screens.
    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

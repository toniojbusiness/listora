import XCTest

/// The item's screen against the real API of the local stack: an item's measurements stand
/// right under its size, in the order a buyer reads them, whatever order they were saved in.
@MainActor
final class ItemMeasurementsUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testAnItemsMeasurementsStandUnderItsSize() async throws {
        let stack = try E2EStack.fromEnvironment()
        let item = try await stack.seedReadyItem(details: [
            "sizeLabel": "M",
            "category": "clothing/tops/t_shirts",
            // Saved length first: a top reads pit to pit, then length.
            "measurements": [
                ["name": "length", "value": 27.5, "unit": "in"],
                ["name": "pit_to_pit", "value": 21, "unit": "in"],
            ],
        ])
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        let inventory = app.areaButton("Inventory")
        XCTAssertTrue(inventory.waitForExistence(timeout: 10))
        inventory.tap()
        let row = app.buttons["inventory.row.\(item.sku)"]
        try require(row.waitForExistence(timeout: 15), "the seeded item is not in the inventory")
        row.tap()
        try require(app.staticTexts["item.title"].waitForExistence(timeout: 15), "the item did not open")

        let size = app.buttons["item.size"]
        let pitToPit = app.staticTexts["item.measurement.pit_to_pit"]
        let length = app.staticTexts["item.measurement.length"]
        try require(app.scroll(to: length), "the item's screen shows no measurements")
        XCTAssertEqual(size.label, "Size, M")
        XCTAssertEqual(pitToPit.label, "Pit to pit, 21\"")
        XCTAssertEqual(length.label, "Length, 27.5\"")
        // Right under the size, in a buyer's order.
        XCTAssertLessThan(size.frame.minY, pitToPit.frame.minY, "the measurements are not under the size")
        XCTAssertLessThan(pitToPit.frame.minY, length.frame.minY, "pit to pit does not come first")
        XCTAssertLessThan(length.frame.maxY - size.frame.minY, 140, "something stands between the size and them")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Item - measurements under the size"
        shot.lifetime = .keepAlways
        add(shot)
    }
}

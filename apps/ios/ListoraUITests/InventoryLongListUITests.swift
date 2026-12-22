import XCTest

/// A long Inventory list against the local stack (docs/features/inventory.md, "A long list"),
/// on an account of its own with invented items: more load as she scrolls, the list says how
/// many there are, opening an item and coming back leaves her where she was with her filter,
/// and items added meanwhile show without the list starting over.
@MainActor
final class InventoryLongListUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testMoreItemsLoadAsSheScrollsAndAnItemOpenedAndClosedLeavesHerWhereSheWas() async throws {
        let stack = try await E2EStack.fromEnvironment().freshAccount()
        let skus = try await stack.seedLongInventory(count: 160)
        launch(signedInTo: stack)

        let count = app.staticTexts["inventory.count"]
        try require(count.waitForExistence(timeout: 20), "the list does not say how many items there are")
        try require(waitForLabel(of: count, "50 of 160 items"), "the count reads \(count.label)")

        // Item 120, far past the first fifty: no button and no refresh, only scrolling.
        let far = row(skus[119])
        try require(app.scroll(to: far, swipes: 40), "item 120 never came on screen")
        try require(loaded(in: count) >= 120, "the count reads \(count.label) with item 120 on screen")
        let loadedBefore = loaded(in: count)
        let placeBefore = far.frame

        // Open it and come back: the same rows, at the same place.
        far.tap()
        try require(app.goBack(from: "Item"), "the item did not open, or did not close")
        try require(far.waitForExistence(timeout: 10), "item 120 is gone after coming back: the list started over")
        try require(waitForFrame(of: far, placeBefore), "item 120 moved from \(placeBefore) to \(far.frame)")
        XCTAssertGreaterThanOrEqual(loaded(in: count), loadedBefore, "rows were dropped: \(count.label)")
        keepScreenshot("Back from item 120")

        // A filter stays on as well: the 53 that are ready to list.
        let ready = app.buttons["inventory.filter.ready"]
        ready.tap()
        try require(waitForLabel(of: count, "50 of 53 items"), "the count reads \(count.label) under Ready to list")
        let firstReady = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'inventory.row.'")).firstMatch
        try require(firstReady.waitForExistence(timeout: 10), "no ready item")
        firstReady.tap()
        try require(app.goBack(from: "Item"), "the ready item did not open, or did not close")
        try require(ready.wait(until: NSPredicate(format: "isSelected == true")), "the filter was dropped")
        try require(waitForLabel(of: count, "50 of 53 items"), "the count reads \(count.label) after coming back")
    }

    func testItemsAddedMeanwhileShowWithoutTheListStartingOverAlsoAfterTheBackground() async throws {
        let stack = try await E2EStack.fromEnvironment().freshAccount()
        let skus = try await stack.seedLongInventory(count: 120)
        launch(signedInTo: stack)

        let count = app.staticTexts["inventory.count"]
        try require(count.waitForExistence(timeout: 20), "the list does not say how many items there are")
        let far = row(skus[89])
        try require(app.scroll(to: far, swipes: 40), "item 90 never came on screen")

        // Five more arrive (as an import brings them); she looks at Today and comes back.
        let added = try await stack.seedLongInventory(count: 5)
        app.areaButton("Today").tap()
        app.areaButton("Inventory").tap()
        try require(waitForTotal(in: count, 125), "the count reads \(count.label), not 125 in all")
        try require(far.waitForExistence(timeout: 10), "item 90 is gone: the list started over")
        XCTAssertGreaterThanOrEqual(loaded(in: count), 90, "rows were dropped: \(count.label)")

        // The same after the app was in the background.
        _ = try await stack.seedLongInventory(count: 3)
        XCUIDevice.shared.press(.home)
        app.activate()
        try require(waitForTotal(in: count, 128), "the count reads \(count.label), not 128 in all")
        try require(far.waitForExistence(timeout: 10), "item 90 is gone after the background")
        keepScreenshot("After the background")

        // And the new ones are at the top of the list.
        let newest = row(added[0])
        try require(app.scroll(to: newest, down: true, swipes: 40), "the items added meanwhile are not in the list")
    }

    /// A measurement, not a check: run by hand with `TEST_RUNNER_LISTORA_MEASURE_LONG_LIST=600`
    /// (docs/features/performance.md, "The Inventory list"). It prints one `LONGLIST` line per
    /// number, and rests at the end of the list so the app's memory can be read there.
    func testMeasuresALongList() async throws {
        guard let wanted = ProcessInfo.processInfo.environment["LISTORA_MEASURE_LONG_LIST"], let items = Int(wanted)
        else {
            throw XCTSkip("A measurement, run by hand with TEST_RUNNER_LISTORA_MEASURE_LONG_LIST=600")
        }
        let stack = try await E2EStack.fromEnvironment().freshAccount()
        let skus = try await stack.seedLongInventory(count: items)
        app.launchEnvironment = environment(signedInTo: stack)
        app.launch()
        let inventory = app.areaButton("Inventory")
        try require(inventory.waitForExistence(timeout: 20), "no Inventory tab")

        var clock = Date()
        inventory.tap()
        try require(row(skus[0]).waitForExistence(timeout: 30), "the first item never showed")
        report("first_rows_seconds", Date().timeIntervalSince(clock))

        clock = Date()
        let last = row(skus[items - 1])
        var swipes = 0
        while !last.exists, swipes < items {
            app.swipeUp(velocity: .fast)
            swipes += 1
        }
        try require(last.exists, "the last item never came on screen after \(swipes) swipes")
        report("scroll_to_end_seconds", Date().timeIntervalSince(clock))
        report("scroll_to_end_swipes", Double(swipes))
        report("count_label", 0, note: app.staticTexts["inventory.count"].label)

        // Open the last item and come back: how long until it is on screen again.
        try require(app.scroll(to: last, swipes: 5), "the last item cannot be tapped")
        last.tap()
        try require(app.navigationBars["Item"].waitForExistence(timeout: 15), "the item did not open")
        clock = Date()
        app.navigationBars["Item"].buttons.element(boundBy: 0).tap()
        let back = last.waitForExistence(timeout: 2)
        report("back_to_place_seconds", back ? Date().timeIntervalSince(clock) : -1, note: back ? "" : "place lost")

        // The memory is read from outside while the list rests at its end.
        report("resting_at_end", 0)
        try await Task.sleep(for: .seconds(12))
        report("done", 0)
    }

    private func report(_ name: String, _ value: TimeInterval, note: String = "") {
        print("LONGLIST \(name)=\(String(format: "%.2f", value)) \(note)")
    }

    private func environment(signedInTo stack: E2EStack) -> [String: String] {
        [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
    }

    private func launch(signedInTo stack: E2EStack) {
        app.launchEnvironment = environment(signedInTo: stack)
        app.launch()
        let inventory = app.areaButton("Inventory")
        XCTAssertTrue(inventory.waitForExistence(timeout: 15))
        inventory.tap()
    }

    private func row(_ sku: String) -> XCUIElement {
        app.buttons["inventory.row.\(sku)"]
    }

    /// How many items the count says are loaded: the 120 of "120 of 160 items" or "120 items".
    private func loaded(in count: XCUIElement) -> Int {
        count.label.split(separator: " ").first.flatMap { Int($0) } ?? 0
    }

    /// Waits until the count says there are `total` items in all, however many are loaded.
    private func waitForTotal(in count: XCUIElement, _ total: Int, timeout: TimeInterval = 20) -> Bool {
        count.wait(
            until: NSPredicate(format: "label ENDSWITH %@ OR label == %@", " of \(total) items", "\(total) items"),
            timeout: timeout,
        )
    }

    private func waitForLabel(of element: XCUIElement, _ label: String, timeout: TimeInterval = 20) -> Bool {
        element.wait(until: NSPredicate(format: "label == %@", label), timeout: timeout)
    }

    /// Waits until `element` stands where `frame` is, to the point.
    private func waitForFrame(of element: XCUIElement, _ frame: CGRect, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if abs(element.frame.minY - frame.minY) <= 1, abs(element.frame.minX - frame.minX) <= 1 {
                return true
            }
            usleep(200_000)
        } while Date() < deadline
        return false
    }

    private func keepScreenshot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}

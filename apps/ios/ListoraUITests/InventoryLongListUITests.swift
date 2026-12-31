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
        // How many are loaded at first depends on how many rows the screen holds (the next page
        // is read ahead of the end): fewer than all of them, of 160.
        try require(waitForTotal(in: count, 160), "the count reads \(count.label)")
        XCTAssertLessThan(loaded(in: count), 160, "everything was loaded at once: \(count.label)")

        // Item 70, past the first fifty: no button and no refresh, only scrolling.
        let far = row(skus[69])
        try require(app.scroll(to: far, swipes: 60), "item 70 never came on screen")
        try require(loaded(in: count) >= 70, "the count reads \(count.label) with item 70 on screen")
        let loadedBefore = loaded(in: count)
        let placeBefore = far.frame

        // Open it and come back: the same rows, at the same place.
        far.tap()
        try require(app.goBack(from: "Item"), "the item did not open, or did not close")
        try require(far.waitForExistence(timeout: 10), "item 70 is gone after coming back: the list started over")
        try require(waitForFrame(of: far, placeBefore), "item 70 moved from \(placeBefore) to \(far.frame)")
        XCTAssertGreaterThanOrEqual(loaded(in: count), loadedBefore, "rows were dropped: \(count.label)")
        keepScreenshot("Back from item 70")

        // A filter stays on as well: the 53 that are ready to list.
        let ready = app.buttons["inventory.filter.ready"]
        ready.tap()
        try require(waitForTotal(in: count, 53), "the count reads \(count.label) under Ready to list")
        // The new list is shown from its top, though she was far down the last one.
        let firstReady = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'inventory.row.'")).firstMatch
        try require(firstReady.waitForExistence(timeout: 10), "no ready item")
        try require(
            firstReady.wait(until: NSPredicate(format: "isHittable == true")),
            "the filtered list did not start at its top: its first item is at \(firstReady.frame)",
        )
        firstReady.tap()
        try require(app.goBack(from: "Item"), "the ready item did not open, or did not close")
        try require(ready.wait(until: NSPredicate(format: "isSelected == true")), "the filter was dropped")
        try require(waitForTotal(in: count, 53), "the count reads \(count.label) after coming back")
    }

    func testItemsAddedMeanwhileShowWithoutTheListStartingOverAlsoAfterTheBackground() async throws {
        let stack = try await E2EStack.fromEnvironment().freshAccount()
        let skus = try await stack.seedLongInventory(count: 120)
        launch(signedInTo: stack)

        let count = app.staticTexts["inventory.count"]
        try require(count.waitForExistence(timeout: 20), "the list does not say how many items there are")
        let far = row(skus[69])
        try require(app.scroll(to: far, swipes: 60), "item 70 never came on screen")
        let place = settledFrame(of: far)
        keepScreenshot("Before more items arrive")

        // Five more arrive (as an import brings them); she looks at Today and comes back.
        let added = try await stack.seedLongInventory(count: 5)
        app.areaButton("Today").tap()
        app.areaButton("Inventory").tap()
        try require(waitForTotal(in: count, 125), "the count reads \(count.label), not 125 in all")
        try require(far.waitForExistence(timeout: 10), "item 70 is gone: the list started over")
        XCTAssertGreaterThanOrEqual(loaded(in: count), 70, "rows were dropped: \(count.label)")
        // Five new rows above her, and what she is looking at has not moved.
        try require(waitForFrame(of: far, place), "item 70 moved from \(place) to \(far.frame)")
        keepScreenshot("After five more arrived")

        // The same after the app was in the background.
        _ = try await stack.seedLongInventory(count: 3)
        XCUIDevice.shared.press(.home)
        app.activate()
        try require(waitForTotal(in: count, 128), "the count reads \(count.label), not 128 in all")
        try require(far.waitForExistence(timeout: 10), "item 70 is gone after the background")
        try require(waitForFrame(of: far, place), "item 70 moved from \(place) to \(far.frame) after the background")
        keepScreenshot("After the background")

        // And the new ones are at the top of the list.
        let newest = row(added[0])
        try require(app.scroll(to: newest, down: true, swipes: 60), "the items added meanwhile are not in the list")
    }

    func testHerFilterSearchAndPlaceComeBackAfterTheSystemEndedTheApp() async throws {
        let stack = try await E2EStack.fromEnvironment().freshAccount()
        let skus = try await stack.seedLongInventory(count: 160)
        launch(signedInTo: stack)
        let count = app.staticTexts["inventory.count"]
        try require(count.waitForExistence(timeout: 20), "the list does not say how many items there are")
        let ready = app.buttons["inventory.filter.ready"]
        try require(ready.waitForExistence(timeout: 10), "no filter for what is ready to list")
        if ready.frame.maxX > app.windows.firstMatch.frame.maxX {
            // A narrow screen shows the first filters only.
            app.buttons["inventory.filter.needsYou"].swipeLeft()
        }
        ready.tap()
        try require(waitForTotal(in: count, 53), "the count reads \(count.label) under Ready to list")
        // Every third is ready to list, from the second newest on: the 35th of them.
        let sku = skus[1 + 3 * 34]
        let far = row(sku)
        try require(app.scroll(to: far, swipes: 60), "\(sku) never came on screen")
        let place = settledFrame(of: far)
        keepScreenshot("Before the app was ended")

        // In the background the system ends it; the next start keeps what the device holds.
        XCUIDevice.shared.press(.home)
        _ = app.wait(for: .runningBackground, timeout: 10)
        app.terminate()
        // Three more came meanwhile, one of them ready to list, above where she was.
        _ = try await stack.seedLongInventory(count: 3)
        app.launchEnvironment["LISTORA_RESET_LOCAL_DATA"] = nil
        app.launch()
        app.areaButton("Inventory").tap()
        try require(far.waitForExistence(timeout: 20), "she is not where she was")
        try require(waitForFrame(of: far, place), "\(sku) moved from \(place) to \(far.frame)")
        XCTAssertTrue(app.buttons["inventory.filter.ready"].isSelected, "the filter was dropped")
        keepScreenshot("After the app started again")

        // A search comes back as well.
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("coat")
        _ = count.waitForExistence(timeout: 10)
        try await Task.sleep(for: .seconds(1))
        app.terminate()
        app.launch()
        app.areaButton("Inventory").tap()
        let search = app.searchFields.firstMatch
        try require(search.waitForExistence(timeout: 20), "no search field")
        XCTAssertEqual(search.value as? String, "coat")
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
        let count = app.staticTexts["inventory.count"]
        while !last.exists, swipes < items {
            app.swipeUp(velocity: .fast)
            swipes += 1
            if swipes.isMultiple(of: 10) {
                // A build from before the count has none to read.
                report("swipes", Double(swipes), note: count.exists ? count.label : "no count")
            }
        }
        try require(last.exists, "the last item never came on screen after \(swipes) swipes")
        report("scroll_to_end_seconds", Date().timeIntervalSince(clock))
        report("scroll_to_end_swipes", Double(swipes))
        report("count_label", 0, note: count.exists ? count.label : "no count")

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

    /// Where `element` is once the list has stopped moving.
    private func settledFrame(of element: XCUIElement) -> CGRect {
        var last = element.frame
        for _ in 0 ..< 25 {
            usleep(200_000)
            let now = element.frame
            if now == last {
                break
            }
            last = now
        }
        return last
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

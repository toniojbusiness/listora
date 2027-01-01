import XCTest

/// The Reports screen against the real API (the local stack `make ios-test` starts): a sale
/// recorded through the API shows up in this year's revenue exactly as the server reports it,
/// with the seller's own marketplace row, the next year is not offered, and the year's sales
/// export is prepared as a file ready to share.
@MainActor
final class ReportsUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testShowsTheServersYearAndPreparesTheSalesFile() async throws {
        let stack = try E2EStack.fromEnvironment()
        let item = try await stack.seedReadyItem()
        try await stack.recordSale(itemID: item.id, marketplace: "mercari", priceCents: 4500)
        let year = Calendar.current.component(.year, from: Date())
        let expected = try await yearRevenueCents(stack, year: year)
        XCTAssertGreaterThanOrEqual(expected, 4500)
        launch(signedInTo: stack)

        app.areaButton("Sales").tap()
        let entry = app.buttons["sales.reports"]
        scrollTo(entry)
        let shownYear = app.staticTexts["reports.year"]
        XCTAssertTrue(entry.tap(until: shownYear), "Reports did not open")

        // The year's revenue, as the server computed it, and no year after this one.
        let revenue = app.descendants(matching: .any)["reports.revenue"]
        XCTAssertTrue(revenue.waitForExistence(timeout: 15))
        XCTAssertTrue(revenue.label.contains(Self.money(expected)), revenue.label)
        XCTAssertEqual(shownYear.label, String(year))
        XCTAssertFalse(app.buttons["reports.next"].isEnabled)
        keepScreenshot("Reports")

        // The seller's own Mercari totals.
        let mercari = app.descendants(matching: .any)["reports.marketplace.mercari"]
        scrollTo(mercari)
        XCTAssertTrue(mercari.label.contains("Mercari"), mercari.label)

        // The sales file for the year, saved and ready for the share sheet.
        let prepare = app.buttons["reports.export.sales.prepare"]
        scrollTo(prepare)
        prepare.tap()
        let share = app.buttons["reports.export.sales.share"]
        XCTAssertTrue(share.waitForExistence(timeout: 15))
        let fileName = app.staticTexts.matching(
            NSPredicate(format: "label BEGINSWITH %@", "listora-sales-\(year).csv"),
        ).firstMatch
        XCTAssertTrue(fileName.waitForExistence(timeout: 5))
        keepScreenshot("Reports exports")
    }

    /// An expense is added by hand, then opened from its row, which says Edit, and changed: the
    /// list shows the change once the server has it.
    func testAnExpenseIsAddedThenOpenedFromItsRowAndChanged() async throws {
        let stack = try E2EStack.fromEnvironment()
        // Sales shows the way to Reports once there is a sale.
        let item = try await stack.seedReadyItem()
        try await stack.recordSale(itemID: item.id, marketplace: "mercari", priceCents: 4500)
        launch(signedInTo: stack)
        app.areaButton("Sales").tap()
        let entry = app.buttons["sales.reports"]
        scrollTo(entry)
        try require(entry.tap(until: app.staticTexts["reports.year"]), "Reports did not open")
        // The year is read before its expenses show under it.
        let revenue = app.descendants(matching: .any)["reports.revenue"]
        try require(revenue.waitForExistence(timeout: 15), "the year's report did not load")
        let open = app.descendants(matching: .any)["reports.expenses.open"].firstMatch
        for _ in 0 ..< 8 where !(open.exists && open.isHittable) {
            app.swipeUp(velocity: .slow)
        }
        if !open.exists {
            keepScreenshot("Reports - no way to the expenses")
        }
        try require(open.exists, "Reports has no way to the year's expenses")
        let add = app.buttons["expenses.add"]
        try require(open.tap(until: add), "the year's expenses did not open")

        // Miles driven, with a note of its own, so the row is this test's.
        let note = "Trip \(Int.random(in: 1000 ... 9999))"
        add.tap()
        let miles = app.textFields["addExpense.miles"]
        try require(miles.waitForExistence(timeout: 10), "Add expense did not open")
        try require(miles.tapForFocus(), "the miles field did not take the keyboard")
        miles.typeText("31")
        try require(app.textFields["addExpense.note"].typeChecked(note), "could not type the note")
        let save = app.buttons["addExpense.save"]
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), "the expense was not added")

        // Its row says Edit, and a tap opens the expense as it is, with nothing to save yet.
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", note)).firstMatch
        try require(row.waitForExistence(timeout: 15), "the expense is not in the list")
        XCTAssertTrue(row.label.contains("31 mi"), row.label)
        XCTAssertTrue(row.label.contains("Edit"), row.label)
        try require(row.tap(until: save, timeout: 5), "the expense did not open to change")
        XCTAssertEqual(save.label, "Save")
        XCTAssertFalse(save.isEnabled, "Save is on with nothing changed")
        XCTAssertEqual(miles.value as? String, "31")
        keepScreenshot("Edit expense")

        // The miles are corrected and saved; the list shows them.
        try require(miles.tapForFocus(), "the miles field did not take the keyboard")
        miles.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4) + "34")
        try require(save.wait(until: NSPredicate(format: "isEnabled == true")), "Save stayed off after a change")
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), "the change was not saved")
        let changed = app.buttons.matching(
            NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", note, "34 mi"),
        ).firstMatch
        try require(changed.waitForExistence(timeout: 15), "the list does not show the changed miles")
        keepScreenshot("Expenses")
    }

    // MARK: Helpers

    /// The year's revenue, as the API reports it (`getYearReport`).
    private func yearRevenueCents(_ stack: E2EStack, year: Int) async throws -> Int {
        var components = URLComponents(
            url: stack.apiURL.appending(path: "v1/reports/year"),
            resolvingAgainstBaseURL: false,
        )
        components?.queryItems = [
            URLQueryItem(name: "year", value: String(year)),
            URLQueryItem(name: "timeZone", value: TimeZone.current.identifier),
        ]
        var request = try URLRequest(url: XCTUnwrap(components?.url))
        request.setValue("Bearer \(stack.token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(ReportsYearBody.self, from: data).total.revenue.amountCents
    }

    /// "$12.50", as the app formats money.
    private static func money(_ cents: Int) -> String {
        (Decimal(cents) / 100).formatted(.currency(code: "USD"))
    }

    private func scrollTo(_ element: XCUIElement) {
        for _ in 0 ..< 8 where !(element.exists && element.isHittable) {
            app.swipeUp()
        }
        XCTAssertTrue(element.waitForExistence(timeout: 5))
    }

    private func launch(signedInTo stack: E2EStack) {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        XCTAssertTrue(app.areaButton("Inventory").waitForExistence(timeout: 10))
    }

    /// Keeps a screenshot in the result bundle, passing or not, for reviewing the screens.
    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// The parts of the contract's `YearReport` the test checks.
private struct ReportsYearBody: Decodable {
    let total: ReportsYearTotals
}

private struct ReportsYearTotals: Decodable {
    let revenue: SavedMoney
}

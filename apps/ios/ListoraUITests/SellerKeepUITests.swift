import XCTest

/// What the seller keeps, against the real API and worker (the local stack `make ios-test`
/// starts, docs/features/profit.md), on whatever simulator runs it, an iPhone or an iPad. The
/// stack seeds a client of its own with one item that sold on Poshmark for $100.00, so the
/// account sells for clients: Today's money, the profit dashboard, and Reports then lead with
/// "You keep", the server's figure, with the whole shop's profit and the clients' share under
/// it adding up to it.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each screen there, as `<ipad|iphone>-keep-<screen>.png`.
@MainActor
final class SellerKeepUITests: XCTestCase {
    private let app = XCUIApplication()

    /// The simulator is an iPad, whose full-screen window has the sidebar. The test may ask what
    /// it drives; the app never does, it follows its window's width.
    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testTodayProfitAndReportsLeadWithWhatTheSellerKeeps() async throws {
        let stack = try E2EStack.fromEnvironment()
        try await stack.seedSoldClientItem()
        let month = Self.thisMonth()
        let zone = TimeZone.current.identifier
        let profit = try await stack.profitSummary(firstDay: month.firstDay, lastDay: month.lastDay, timeZone: zone)
        let monthKeep = try XCTUnwrap(profit.keep, "the server gives a seller with a client no figure of their own")
        let weekKeep = try await stack.thisWeeksKeep(timeZone: zone)
        let year = Calendar.current.component(.year, from: Date())
        let yearKeep = try await stack.yearsKeep(year: year, timeZone: zone)
        // The server's own lines add up to its figure, to the cent.
        for keep in [monthKeep, weekKeep] {
            let amount = try XCTUnwrap(keep.amount)
            try require(
                keep.parts.reduce(0) { $0 + $1.amount.amountCents } == amount.amountCents,
                "the server's parts do not add up to \(amount.amountCents)",
            )
        }
        try launch(signedInTo: stack)

        try todayLeads(with: weekKeep)
        try theProfitDashboardLeads(with: monthKeep)
        try reportsLeads(with: yearKeep)
    }

    // MARK: Steps

    /// Today: the week leads with what she keeps, the whole shop and her clients' share under it.
    private func todayLeads(with keep: SellerKeepBody) throws {
        try openArea("Today")
        try scrollTo("today.money.keep")
        try requireLabel(of: "today.money.keep", contains: keep.label)
        try requireLabel(of: "today.money.keep", contains: Self.shortMoney(XCTUnwrap(keep.amount).amountCents))
        try requireParts(of: keep, under: "today.money.keep.part", money: Self.shortMoney)
        // The whole card in the picture: its last line clear of the tab rail.
        try scrollTo("today.money.keep.part.\(keep.parts.count - 1)")
        nudgeUp()
        try shot("today")
    }

    /// The profit dashboard: this month, the same way, and no whole-shop profit in its place.
    private func theProfitDashboardLeads(with keep: SellerKeepBody) throws {
        try openArea("Sales")
        let entry = app.buttons["sales.profit"]
        try require(entry.waitForExistence(timeout: 15), "the Sales tab has no way to the profit dashboard")
        try shot("sales")
        entry.tap()
        let figure = app.staticTexts["profit.keep"]
        try require(figure.waitForExistence(timeout: 15), "the dashboard does not lead with what she keeps")
        try require(figure.label.hasPrefix(keep.label), figure.label)
        try require(figure.label.hasSuffix(Self.money(XCTUnwrap(keep.amount).amountCents)), figure.label)
        try require(!app.staticTexts["profit.netProfit"].exists, "the dashboard still leads with the whole profit")
        try scrollTo("profit.keep.part.0")
        try requireParts(of: keep, under: "profit.keep.part", money: Self.money)
        try shot("profit")
        try scrollTo("profit.wholeShopNote")
        try shot("profit-chart")
        try require(app.goBack(from: "Profit"), "the profit dashboard did not close")
    }

    /// Reports: the year. A report guesses nothing, so a figure that is not final is not shown.
    private func reportsLeads(with keep: SellerKeepBody) throws {
        let reports = app.buttons["sales.reports"]
        for _ in 0 ..< 6 where !reports.exists || !reports.isHittable {
            app.swipeUp()
        }
        try require(reports.tap(until: app.staticTexts["reports.year"]), "Reports did not open")
        try require(element("reports.keep").waitForExistence(timeout: 15), "Reports does not lead with what she keeps")
        if let amount = keep.amount {
            try requireLabel(of: "reports.keep", contains: Self.money(amount.amountCents))
            try requireParts(of: keep, under: "reports.keep.part", money: Self.money)
        } else {
            try requireLabel(of: "reports.keep", contains: "Not known yet")
            try requireLabel(of: "reports.keep", contains: XCTUnwrap(keep.note))
        }
        try shot("reports")
    }

    private func launch(signedInTo stack: E2EStack) throws {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        let frame = isPad ? app.otherElements["sidebar"] : app.tabRail
        try require(frame.waitForExistence(timeout: 15), "the app did not open signed in")
    }

    /// One of the five areas: a sidebar row in a wide window, a tab of the rail in a narrow one.
    private func openArea(_ title: String) throws {
        let button = (isPad ? app.otherElements["sidebar"] : app.tabRail).buttons[title]
        try require(button.waitForExistence(timeout: 10), "no \(title) in the app's frame")
        button.tap()
    }

    /// Each of the server's lines is on screen under the figure, with its name and its amount.
    private func requireParts(of keep: SellerKeepBody, under prefix: String, money: (Int) -> String) throws {
        for (index, part) in keep.parts.enumerated() {
            try requireLabel(of: "\(prefix).\(index)", contains: part.label)
            try requireLabel(of: "\(prefix).\(index)", contains: money(part.amount.amountCents))
        }
    }

    // MARK: Reading the screen

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    private func label(of identifier: String) -> String {
        let found = element(identifier)
        return found.exists ? found.label : ""
    }

    private func scrollTo(_ identifier: String) throws {
        let found = element(identifier)
        for _ in 0 ..< 8 where !(found.exists && found.isHittable) {
            app.swipeUp()
        }
        try require(found.waitForExistence(timeout: 10), "\(identifier) is not on the screen")
    }

    /// A short drag up, to lift what was just scrolled to clear of the screen's bottom edge.
    private func nudgeUp() {
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
        from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)))
    }

    /// Waits for the element's label to contain `text`: an amount follows the server's answer.
    private func requireLabel(
        of identifier: String,
        contains text: String,
        timeout: TimeInterval = 15,
        file: StaticString = #filePath,
        line: UInt = #line,
    ) throws {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS[c] %@", text),
            object: element(identifier),
        )
        let found = XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
        try require(
            found,
            "\(identifier) reads \"\(label(of: identifier))\", not \"\(text)\"",
            file: file,
            line: line,
        )
    }

    /// "$37.50", as the profit dashboard and Reports write an amount.
    private static func money(_ cents: Int) -> String {
        (Decimal(cents) / 100).formatted(.currency(code: "USD"))
    }

    /// "$48" or "$37.50", as Today writes an amount: whole dollars drop the cents.
    private static func shortMoney(_ cents: Int) -> String {
        (Decimal(cents) / 100).formatted(
            .currency(code: "USD").precision(.fractionLength(cents.isMultiple(of: 100) ? 0 : 2)),
        )
    }

    /// The first and last day of this month, `YYYY-MM-DD`, as the app asks for them.
    private static func thisMonth() -> (firstDay: String, lastDay: String) {
        let calendar = Calendar.current
        let interval = calendar.dateInterval(of: .month, for: Date()) ?? DateInterval()
        let last = calendar.date(byAdding: .day, value: -1, to: interval.end) ?? interval.end
        return (day(interval.start, calendar), day(last, calendar))
    }

    private static func day(_ date: Date, _ calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// Saves the screen as `<ipad|iphone>-keep-<name>.png` in `LISTORA_SCREENSHOT_DIR`, and keeps
    /// it in the result bundle either way.
    private func shot(_ name: String, settle: TimeInterval = 1) throws {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let screenshot = XCUIScreen.main.screenshot()
        let file = "\(isPad ? "ipad" : "iphone")-keep-\(name).png"
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = file
        attachment.lifetime = .keepAlways
        add(attachment)
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        let directory = URL(filePath: path, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try screenshot.pngRepresentation.write(to: directory.appending(path: file))
    }
}

// MARK: The stack

/// The parts of the contract's `Today` the test checks.
private struct TodayBody: Decodable {
    struct Money: Decodable {
        let thisWeek: KeepHolder
    }

    let money: Money
}

/// A week's or a year's totals: only what the seller keeps of them.
private struct KeepHolder: Decodable {
    let keep: SellerKeepBody?
}

/// The parts of the contract's `YearReport` the test checks.
private struct YearBody: Decodable {
    let total: KeepHolder
}

extension E2EStack {
    /// A client of its own with one item sold on Poshmark for $100.00 just now, its fees an
    /// estimate (`POST /consignment/sale`, packages/e2e `seedClientSale`).
    fileprivate func seedSoldClientItem() async throws {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: "consignment/sale"))
        request.httpMethod = "POST"
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
    }

    /// What the seller keeps of the last 7 days, as the server has it (`getToday`).
    fileprivate func thisWeeksKeep(timeZone: String) async throws -> SellerKeepBody {
        let body: TodayBody = try await read("v1/today", query: [URLQueryItem(name: "timeZone", value: timeZone)])
        return try XCTUnwrap(body.money.thisWeek.keep, "Today gives a seller with a client no figure of their own")
    }

    /// What the seller keeps of the year, as the server has it (`getYearReport`).
    fileprivate func yearsKeep(year: Int, timeZone: String) async throws -> SellerKeepBody {
        let body: YearBody = try await read("v1/reports/year", query: [
            URLQueryItem(name: "year", value: String(year)),
            URLQueryItem(name: "timeZone", value: timeZone),
        ])
        return try XCTUnwrap(body.total.keep, "Reports gives a seller with a client no figure of their own")
    }

    private func read<Body: Decodable>(_ path: String, query: [URLQueryItem]) async throws -> Body {
        var components = URLComponents(url: apiURL.appending(path: path), resolvingAgainstBaseURL: false)
        components?.queryItems = query
        var request = try URLRequest(url: XCTUnwrap(components?.url))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(Body.self, from: data)
    }
}

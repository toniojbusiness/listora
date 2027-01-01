import XCTest

/// Consignment money against the real API and worker (the local stack `make ios-test` starts,
/// docs/features/consignment.md), on whatever simulator runs it, an iPhone or an iPad. The stack
/// seeds a client of its own with one item that sold on Poshmark for $100.00, its fees an
/// estimate. The sale's screen shows the split as estimated and takes the payout the site
/// showed; the client's statement is then marked paid; a supplies purchase is logged; and the
/// take-home is the server's.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-money-<screen>.png`.
@MainActor
final class ConsignmentMoneyUITests: XCTestCase {
    private let app = XCUIApplication()

    /// The simulator is an iPad, whose full-screen window has the sidebar. The test may ask what
    /// it drives; the app never does, it follows its window's width.
    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testASoldClientItemIsSplitItsStatementPaidAndTheTakeHomeShown() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedClientSale()
        try launch(signedInTo: stack)

        try makeTheSplitFinalOnTheSale(of: seed)
        try openMoney()
        let clientRow = try markTheStatementPaid(of: seed)
        let paid = try await stack.statement(clientID: seed.client.id)
        try require(paid.status == "paid", "the server has the statement as \(paid.status)")
        try require(paid.payout?.amount.amountCents == 3300, "the server recorded another payout")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        try require(clientRow.waitForExistence(timeout: 15))
        try require(clientRow.label.contains("Paid"), clientRow.label)

        // The supplies log takes a purchase, and the take-home is the server's figure.
        let what = "Poly mailers \(seed.client.codeLetters)"
        try addSupply(what: what, amount: "12.00")
        try changeSupply(what, toAmount: "14.00")
        try shot("supplies")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let takeHome = try await stack.takeHome()
        try require(element("money.takeHome").waitForExistence(timeout: 15))
        try requireLabel(of: "money.takeHome", contains: dollars(takeHome.takeHome.amountCents))
        try require(takeHome.supplies.amountCents >= 1400, "the server's take-home leaves the changed supplies out")
        try require(takeHome.sellerShare.amountCents >= 4950, "the server's take-home leaves the seller's share out")
        try shot("money")
    }

    func testAnEstimatedStatementWaitsForTheSitesPayout() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedClientSale()
        try launch(signedInTo: stack)

        try openMoney()
        let clientRow = app.buttons["money.payday.client-\(seed.client.number)"]
        try require(clientRow.waitForExistence(timeout: 15), "the client is not on payday")
        try require(clientRow.label.contains("1 estimated"), clientRow.label)
        clientRow.tap()

        // Estimated: the statement says why it can't be paid, and offers no Mark paid.
        try require(element("statement.blocker").waitForExistence(timeout: 15), "no reason is given")
        try require(
            label(of: "statement.blocker").contains("Type the payout the site showed"),
            label(of: "statement.blocker"),
        )
        try requireLabel(of: "statement.total", contains: "(estimated)")
        let markPaid = app.buttons["statement.markPaid"]
        try require(!markPaid.exists, "an estimated statement offers Mark paid")
        try shot("statement-estimated")
        let before = try await stack.statement(clientID: seed.client.id)
        try require(before.payBlocker == "estimated_lines", "the server lets the estimated statement be paid")

        // The payout typed on the line makes it final, and the statement payable.
        let typePayout = app.buttons["statement.line.typePayout"]
        try require(typePayout.waitForExistence(timeout: 5), "the estimated line takes no payout")
        typePayout.tap()
        try self.typePayout("82.50", site: "Poshmark")
        try require(markPaid.waitForExistence(timeout: 15), "the statement is still not payable")
        try require(markPaid.label.contains("$33.00"), markPaid.label)
        try require(!element("statement.blocker").exists, "the statement still says it can't be paid")
        try requireLabel(of: "statement.total", contains: "$33.00")
        try shot("statement-ready")
    }

    // MARK: Steps

    /// The sale's screen: the split, estimated until the site's payout is typed, then final.
    private func makeTheSplitFinalOnTheSale(of seed: ClientSaleSeed) throws {
        try openArea("Sales")
        let saleRow = app.buttons["sales.row.\(seed.item.sku)"]
        // Among the account's sales, under the Sales tab's cards: scrolled to, clear of the rail.
        try require(app.scroll(to: saleRow), "the seeded sale is not in the Sales tab")
        saleRow.tap()
        try require(element("saleSplit.estimated").waitForExistence(timeout: 15), "the split is not shown as estimated")
        // Poshmark's 20% is the estimate: $80.00 left, 40% of it the client's.
        try requireLabel(of: "saleSplit.line.0.clientShare", contains: "$32.00")
        try requireLabel(of: "saleSplit.line.0.sellerShare", contains: "Your share (estimated)")
        try requireLabel(of: "sale.profit", contains: "Profit before the split (estimated)")
        try shot("sale-split-estimated")

        // The site paid $82.50: the split is final, and so is the sale's own payout.
        app.buttons["saleSplit.typePayout"].tap()
        try typePayout("82.50", site: "Poshmark")
        try require(element("saleSplit.sitePayout").waitForExistence(timeout: 15), "the typed payout is not shown")
        try requireLabel(of: "saleSplit.sitePayout", contains: "$82.50")
        try requireLabel(of: "saleSplit.line.0.clientShare", contains: "$33.00")
        try requireLabel(of: "saleSplit.line.0.sellerShare", contains: "$49.50")
        try require(!element("saleSplit.estimated").exists, "the split still says estimated")
        try requireLabel(of: "sale.payout", contains: "$82.50")
        try require(!label(of: "sale.payout").contains("estimated"), "the sale's payout still says estimated")
        try shot("sale-split-final")
        try require(app.goBack(from: "Sale"), "the sale's screen did not close")
    }

    /// Money, open: payday lists the client with what they are owed, and their statement is
    /// marked paid. Answers the client's payday row, with the paid statement still on screen.
    private func markTheStatementPaid(of seed: ClientSaleSeed) throws -> XCUIElement {
        let clientRow = app.buttons["money.payday.client-\(seed.client.number)"]
        try require(clientRow.waitForExistence(timeout: 15), "the client is not on payday")
        try require(clientRow.label.contains("$33.00"), clientRow.label)
        try require(clientRow.label.contains("Owed"), clientRow.label)
        try shot("payday")
        clientRow.tap()
        try requireLabel(of: "statement.total", contains: "$33.00")
        try require(label(of: "statement.client").contains(seed.client.name), label(of: "statement.client"))
        try shot("statement-open")
        let markPaid = app.buttons["statement.markPaid"]
        try require(markPaid.waitForExistence(timeout: 5), "an all-final statement offers no Mark paid")
        markPaid.tap()
        let confirm = app.buttons["pay.confirm"]
        try require(confirm.waitForExistence(timeout: 5), "the Mark paid sheet did not open")
        try requireLabel(of: "pay.amount", contains: "$33.00")
        try shot("mark-paid")
        confirm.tap()
        try require(element("statement.payout").waitForExistence(timeout: 15), "the statement is not paid")
        try require(label(of: "statement.status").hasPrefix("Paid"), label(of: "statement.status"))
        try requireLabel(of: "statement.payout", contains: "$33.00")
        try require(!markPaid.exists, "a paid statement still offers Mark paid")
        try shot("statement-paid")
        return clientRow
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

    /// Settings > Business > Money, from Today.
    private func openMoney() throws {
        if isPad {
            app.buttons["sidebar.settings"].tap()
        } else {
            try openArea("Today")
            let avatar = app.buttons["settings.open"].firstMatch
            try require(avatar.waitForExistence(timeout: 10), "no way into Settings")
            avatar.tap()
        }
        try require(app.navigationBars["Settings"].waitForExistence(timeout: 10), "Settings did not open")
        let money = app.buttons["settings.business.money"]
        for _ in 0 ..< 6 where !money.exists || !money.isHittable {
            app.swipeUp()
        }
        try require(money.waitForExistence(timeout: 5), "Settings > Business has no Money row")
        money.tap()
        try require(app.navigationBars["Money"].waitForExistence(timeout: 10), "Money did not open")
        try require(element("money.takeHome").waitForExistence(timeout: 15), "Money did not load")
    }

    /// Types the payout the site showed into the open sheet and saves it.
    private func typePayout(_ amount: String, site: String) throws {
        let field = app.textFields["Payout \(site) showed"]
        try require(field.waitForExistence(timeout: 5), "the payout sheet did not open")
        field.tap()
        field.typeText(amount)
        try shot("site-payout")
        let save = app.buttons["sitePayout.save"]
        try require(save.isEnabled, "the payout can't be saved")
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), label(of: "sitePayout.failure"))
    }

    /// Opens the supplies log from Money and records a purchase.
    private func addSupply(what: String, amount: String) throws {
        let supplies = app.buttons["money.supplies"]
        for _ in 0 ..< 6 where !supplies.exists || !supplies.isHittable {
            app.swipeUp()
        }
        try require(supplies.waitForExistence(timeout: 5), "Money has no supplies card")
        supplies.tap()
        let add = app.buttons["supplies.add"]
        try require(add.waitForExistence(timeout: 10), "the supplies log did not open")
        add.tap()
        let whatField = app.textFields["What you bought"]
        try require(whatField.waitForExistence(timeout: 5), "the Add supplies sheet did not open")
        try require(
            whatField.typeChecked(what),
            "could not type what was bought (field at \(whatField.frame), hittable: \(whatField.isHittable), "
                + "keyboards: \(app.keyboards.count), value: \(String(describing: whatField.value)))",
        )
        let amountField = app.textFields["Amount"]
        try require(amountField.tapForFocus(), "the amount field did not take the keyboard")
        amountField.typeText(amount)
        let save = app.buttons["supply.save"]
        try require(save.isEnabled, "the purchase can't be saved")
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), label(of: "supply.failure"))
    }

    /// Taps the purchase in the log, which opens it to change, corrects what it cost, and saves:
    /// the log then shows the new amount.
    private func changeSupply(_ what: String, toAmount amount: String) throws {
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", what)).firstMatch
        try require(row.waitForExistence(timeout: 15), "the purchase is not in the log")
        // A tap while the Add sheet is still closing is dropped: tap until the purchase opens.
        let save = app.buttons["supply.save"]
        if !row.tap(until: save, timeout: 5) {
            try shot("supplies - the purchase did not open")
        }
        try require(save.exists, "the purchase did not open to change")
        try require(save.label == "Save changes", save.label)
        try require(!save.isEnabled, "Save changes is on with nothing changed")
        try require(element("supply.editNote").exists, "the sheet does not say what a change does")
        try shot("supplies-edit")
        let amountField = app.textFields["Amount"]
        try require(amountField.tapForFocus(), "the amount field did not take the keyboard")
        amountField.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + amount)
        try require(save.wait(until: NSPredicate(format: "isEnabled == true")), "Save changes stayed off")
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), label(of: "supply.failure"))
        let changed = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", what, amount))
        try require(changed.firstMatch.waitForExistence(timeout: 15), "the log does not show the changed amount")
    }

    // MARK: Reading the screen

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    private func label(of identifier: String) -> String {
        let found = element(identifier)
        return found.exists ? found.label : ""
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
            predicate: NSPredicate(format: "label CONTAINS %@", text),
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

    /// "$37.50", as the app writes an amount.
    private func dollars(_ cents: Int) -> String {
        (Decimal(cents) / 100).formatted(.currency(code: "USD"))
    }

    /// Keeps the screen in the result bundle, and saves it where the runner asks for screenshots.
    private func shot(_ name: String, settle: TimeInterval = 1) throws {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let screenshot = XCUIScreen.main.screenshot()
        let file = "\(isPad ? "ipad" : "iphone")-money-\(name).png"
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

/// What the stack's `POST /consignment/sale` seeds (packages/e2e, `seedClientSale`).
private struct ClientSaleSeed: Decodable {
    struct Client: Decodable {
        let id: String
        let number: Int
        let name: String
        let codeLetters: String
    }

    struct Item: Decodable {
        let id: String
        let sku: String
        let clientCode: String?
    }

    let client: Client
    let item: Item
    let saleId: String
}

private struct StatementBody: Decodable {
    struct Payout: Decodable {
        let amount: SavedMoney
    }

    let status: String
    let payBlocker: String?
    let payout: Payout?
}

private struct TakeHomeBody: Decodable {
    let sellerShare: SavedMoney
    let supplies: SavedMoney
    let takeHome: SavedMoney
}

extension E2EStack {
    /// A client of its own with one item sold on Poshmark for $100.00, its fees an estimate.
    fileprivate func seedClientSale() async throws -> ClientSaleSeed {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: "consignment/sale"))
        request.httpMethod = "POST"
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(ClientSaleSeed.self, from: data)
    }

    /// The client's statement for this month, as the server has it.
    fileprivate func statement(clientID: String) async throws -> StatementBody {
        try await consignment("clients/\(clientID)/statements/\(Self.thisMonth)", query: [])
    }

    /// This month's take-home, as the server has it.
    fileprivate func takeHome() async throws -> TakeHomeBody {
        try await consignment("take-home", query: [URLQueryItem(name: "month", value: Self.thisMonth)])
    }

    /// The month the app shows: this one, in the simulator's time zone.
    private static var thisMonth: String {
        let parts = Calendar.current.dateComponents([.year, .month], from: Date())
        return String(format: "%04d-%02d", parts.year ?? 2000, parts.month ?? 1)
    }

    private func consignment<Body: Decodable>(_ path: String, query: [URLQueryItem]) async throws -> Body {
        var components = URLComponents(
            url: apiURL.appending(path: "v1/consignment/\(path)"),
            resolvingAgainstBaseURL: false,
        )
        components?.queryItems = query + [URLQueryItem(name: "timeZone", value: TimeZone.current.identifier)]
        var request = try URLRequest(url: XCTUnwrap(components?.url))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(Body.self, from: data)
    }
}

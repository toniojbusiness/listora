import XCTest

/// Edit on a sale and on a paid statement, against the real API and worker (the local stack
/// `make ios-test` starts; docs/features/sales.md, "Correcting a sale"). The stack seeds a client
/// of its own with one item that sold on Poshmark for $100.00; the test types the site's payout
/// and marks the client's statement paid through the API, as the app would. On the sale's
/// screen, Edit then corrects the fees: the server asks first, in its own sentence, because the
/// client was already paid, and saves only once the word is typed. The paid statement stays
/// paid for what was paid, and its note is then corrected without undoing the payout.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-correction-<screen>.png`.
@MainActor
final class SaleCorrectionUITests: XCTestCase {
    private let app = XCUIApplication()

    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testAPaidSalesFeesAreCorrectedWithTheTypedWordAndThePayoutsNoteIsCorrected() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedPaidClientSale()
        try launch(signedInTo: stack)

        try openTheSale(of: seed)
        try correctTheFees(to: "20.00")
        // The server has the fees as she corrected them, and the statement as it was paid.
        let sale = try await stack.sale(seed.saleId)
        try require(sale.correctedFigures == ["fees"], "the server marks \(sale.correctedFigures ?? []) corrected")
        try require(sale.netProceeds?.amountCents == 8000, "the server's payout is not the corrected one")
        let paid = try await stack.statement(clientID: seed.client.id)
        try require(paid.status == "paid", "the correction undid the payout: \(paid.status)")
        try require(paid.payout?.amount.amountCents == 3300, "the correction changed the amount paid")
        try require(app.goBack(from: "Sale"), "the sale's screen did not close")

        try openTheStatement(of: seed)
        let note = "Paid by Venmo \(seed.client.codeLetters)"
        try correctThePayoutNote(to: note)
        let corrected = try await stack.statement(clientID: seed.client.id)
        try require(corrected.payout?.note == note, "the server's note is \(corrected.payout?.note ?? "none")")
        try require(corrected.status == "paid", "correcting the note undid the payout")
        try require(corrected.payout?.amount.amountCents == 3300, "correcting the note changed the amount paid")
    }

    // MARK: Steps

    private func openTheSale(of seed: PaidSaleSeed) throws {
        try openArea("Sales")
        let saleRow = app.buttons["sales.row.\(seed.item.sku)"]
        try require(app.scroll(to: saleRow), "the seeded sale is not in the Sales tab")
        saleRow.tap()
        try requireLabel(of: "sale.payout", contains: "$82.50")
        try require(app.buttons["sale.edit"].waitForExistence(timeout: 10), "a standing sale offers no Edit")
    }

    /// Edit, the fees typed again, Save: asked with the server's sentence and the typed word.
    private func correctTheFees(to amount: String) throws {
        let save = app.buttons["saleEdit.save"]
        try require(app.buttons["sale.edit"].tap(until: save, timeout: 5), "Edit did not open")
        try require(!save.isEnabled, "Save is on with nothing changed")
        try require(label(of: "saleEdit.note").contains("Listora only"), label(of: "saleEdit.note"))
        try shot("sale-edit")
        let fees = app.textFields["Fees"]
        try require(app.scroll(to: fees), "the sheet has no fees field")
        try require(fees.tapForFocus(), "the fees field did not take the keyboard")
        fees.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + amount)
        try require(save.wait(until: NSPredicate(format: "isEnabled == true")), "Save stayed off")
        save.tap()

        // Their share would be $32.00, not the $33.00 paid: said before anything is saved.
        let question = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "$1.00 less")).firstMatch
        try require(question.waitForExistence(timeout: 15), "the server's question did not come: \(failure)")
        try require(question.label.contains("which you marked paid"), question.label)
        // The box says how to go ahead itself; the server's words on asking again are left out.
        try require(!question.label.contains("send it again"), question.label)
        try shot("sale-edit-paid-question")
        try require(app.confirmRemoval("Save the change"), "the change could not be confirmed")
        try require(save.waitForNonExistence(timeout: 15), "the change was not saved: \(failure)")

        try requireLabel(of: "sale.payout", contains: "$80.00")
        try requireLabel(of: "sale.figures", contains: "You corrected the fees")
        // The fee line is hers now, and no longer said to be from the shop.
        let hers = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@", "Corrected by you")).firstMatch
        try require(hers.waitForExistence(timeout: 5), "the corrected fee still reads as the shop's")
        // The split's line is on the paid statement, so it stays as it was paid.
        try requireLabel(of: "saleSplit.line.0.clientShare", contains: "$33.00")
        try shot("sale-corrected")
        // The history keeps the change in plain words: what it was, and what it is now.
        try require(app.scroll(to: element("sale.history.0")), "the sale's screen shows no history")
        try requireLabel(of: "sale.history.0", contains: "You changed the fees from $17.50 to $20.00")
        try shot("sale-history")
    }

    private var failure: String {
        label(of: "saleEdit.failure")
    }

    /// Settings > Business > Money, then the client's paid statement.
    private func openTheStatement(of seed: PaidSaleSeed) throws {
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
        try require(app.scroll(to: money), "Settings > Business has no Money row")
        money.tap()
        let clientRow = app.buttons["money.payday.client-\(seed.client.number)"]
        try require(clientRow.waitForExistence(timeout: 15), "the client is not on payday")
        clientRow.tap()
        try require(element("statement.payout").waitForExistence(timeout: 15), "the statement is not paid")
    }

    /// "Edit day or note" on the paid statement: the note is typed and saved, the payout stays.
    private func correctThePayoutNote(to note: String) throws {
        let edit = app.buttons["statement.payout.edit"]
        try require(app.scroll(to: edit), "a paid statement offers no way to correct its day or note")
        let save = app.buttons["payoutEdit.save"]
        try require(edit.tap(until: save, timeout: 5), "the payout did not open to correct")
        try require(!save.isEnabled, "Save is on with nothing changed")
        try requireLabel(of: "payoutEdit.amount", contains: "$33.00")
        let field = app.textFields["Note (optional)"]
        try require(field.waitForExistence(timeout: 5), "the sheet has no note field")
        try require(field.typeChecked(note), "could not type the note")
        try shot("payout-edit")
        try require(save.wait(until: NSPredicate(format: "isEnabled == true")), "Save stayed off")
        save.tap()
        try require(save.waitForNonExistence(timeout: 15), label(of: "payoutEdit.failure"))
        let shown = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", note)).firstMatch
        try require(shown.waitForExistence(timeout: 15), "the statement does not show the corrected note")
        try require(label(of: "statement.status").hasPrefix("Paid"), label(of: "statement.status"))
        try requireLabel(of: "statement.payout", contains: "$33.00")
        try shot("payout-corrected")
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
        file: StaticString = #filePath,
        line: UInt = #line,
    ) throws {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS %@", text),
            object: element(identifier),
        )
        let found = XCTWaiter().wait(for: [expectation], timeout: 15) == .completed
        try require(
            found,
            "\(identifier) reads \"\(label(of: identifier))\", not \"\(text)\"",
            file: file,
            line: line,
        )
    }

    /// Keeps the screen in the result bundle, and saves it where the runner asks for screenshots.
    private func shot(_ name: String) throws {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
        let screenshot = XCUIScreen.main.screenshot()
        let file = "\(isPad ? "ipad" : "iphone")-correction-\(name).png"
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
private struct PaidSaleSeed: Decodable {
    struct Client: Decodable {
        let id: String
        let number: Int
        let codeLetters: String
    }

    struct Item: Decodable {
        let sku: String
    }

    let client: Client
    let item: Item
    let saleId: String
}

private struct PaidStatementBody: Decodable {
    struct Payout: Decodable {
        let amount: SavedMoney
        let note: String?
    }

    let status: String
    let payout: Payout?
}

private struct CorrectedSaleBody: Decodable {
    let correctedFigures: [String]?
    let netProceeds: SavedMoney?
}

extension E2EStack {
    /// A client of its own with one item sold on Poshmark for $100.00, the site's payout typed
    /// as $82.50, and the client's statement for this month marked paid for their $33.00.
    fileprivate func seedPaidClientSale() async throws -> PaidSaleSeed {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var seeding = URLRequest(url: base.appending(path: "consignment/sale"))
        seeding.httpMethod = "POST"
        let (data, response) = try await URLSession.shared.data(for: seeding)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
        let seed = try JSONDecoder().decode(PaidSaleSeed.self, from: data)

        _ = try await api(
            "PUT",
            "consignment/sales/\(seed.saleId)/site-payout",
            body: ["payout": ["amountCents": 8250, "currency": "USD"]],
            inTimeZone: true,
        )
        _ = try await api(
            "POST",
            "consignment/clients/\(seed.client.id)/statements/\(Self.thisMonth)/payout",
            body: [
                "paidOn": Self.today,
                "timeZone": TimeZone.current.identifier,
                "expectedTotal": ["amountCents": 3300, "currency": "USD"],
            ],
            headers: ["Idempotency-Key": UUID().uuidString],
        )
        return seed
    }

    /// The client's statement for this month, as the server has it.
    fileprivate func statement(clientID: String) async throws -> PaidStatementBody {
        let path = "consignment/clients/\(clientID)/statements/\(Self.thisMonth)"
        let data = try await api("GET", path, inTimeZone: true)
        return try JSONDecoder().decode(PaidStatementBody.self, from: data)
    }

    /// The sale, as the server has it.
    fileprivate func sale(_ id: String) async throws -> CorrectedSaleBody {
        try await JSONDecoder().decode(CorrectedSaleBody.self, from: api("GET", "sales/\(id)"))
    }

    /// Today and this month, in the simulator's time zone, as the app sends them.
    private static var today: String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", parts.year ?? 2000, parts.month ?? 1, parts.day ?? 1)
    }

    private static var thisMonth: String {
        String(today.prefix(7))
    }

    /// One call to the API as the signed-in seller, with the seller's time zone in the address
    /// where the route reads it there; ends the test unless it is answered 2xx.
    private func api(
        _ method: String,
        _ path: String,
        body: [String: Any]? = nil,
        headers: [String: String] = [:],
        inTimeZone: Bool = false,
    ) async throws -> Data {
        var components = URLComponents(url: apiURL.appending(path: "v1/\(path)"), resolvingAgainstBaseURL: false)
        if inTimeZone {
            components?.queryItems = [URLQueryItem(name: "timeZone", value: TimeZone.current.identifier)]
        }
        var request = try URLRequest(url: XCTUnwrap(components?.url))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        for (name, value) in headers {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(status) else {
            let answer = String(bytes: data, encoding: .utf8) ?? ""
            XCTFail("\(method) \(path) was answered \(status): \(answer)")
            throw RequirementFailed(description: "\(method) \(path) was answered \(status)")
        }
        return data
    }
}

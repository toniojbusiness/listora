import XCTest

/// The clients screens against the local stack (docs/features/clients.md): adding a client with
/// the letters suggested from their name, the warning when another client has the letters, a
/// color picked and changed, sorting the items that wait under "To sort" to a client with the
/// next codes or a code typed by hand, the warning when another item has that code, and the
/// Everyone view; and, in `ClientsUITests+ItemSheet.swift`, a card of a client's page opening the
/// item sheet and the page pulled down. On an iPad the clients are the sidebar's rows; on an iPhone they are reached
/// through Settings > Business > Clients. Every client and item is invented, and made for the
/// test, so it holds whatever the stack's account already has.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-clients-<step>.png`.
@MainActor
final class ClientsUITests: XCTestCase {
    let app = XCUIApplication()
    /// The title of the clients page that is open on an iPhone, to go back from.
    private var openPage: String?

    /// The simulator is an iPad, whose full-screen window has the sidebar. The test may ask what
    /// it drives; the app never does.
    var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testAddAClientWithLettersAnotherHasWarnedAndChangeTheirColor() async throws {
        let stack = try E2EStack.fromEnvironment()
        let api = ClientsAPI(stack: stack)
        var taken = try await Set(api.clients().map(\.codeLetters))
        let other = try await api.createClient(name: "Opal Finch", letters: ClientsAPI.freeLetters(avoiding: taken))
        taken.insert(other.codeLetters)
        let letters = ClientsAPI.freeLetters(avoiding: taken)
        let suggested = try await api.suggestedLetters(name: "Uma Vale")
        try launch(signedInTo: stack)

        // Add a client: the letters follow the name.
        try open("Everyone")
        app.buttons["clients.add"].tap()
        let name = app.textFields["Name"]
        try require(name.waitForExistence(timeout: 10), "the new client sheet did not open")
        try require(name.typeChecked("Uma Vale"))
        let lettersField = app.textFields["Code letters"]
        try require(waitForValue(of: lettersField, suggested), "the letters were not suggested from the name")
        try shot("new-client")

        // Letters another client has are warned about as they are typed.
        try require(lettersField.typeChecked(other.codeLetters))
        let clash = app.descendants(matching: .any)["clients.editor.lettersClash"]
        try require(clash.waitForExistence(timeout: 5), "no warning for letters another client has")
        try require(
            clash.label.contains("Client \(other.number) already has the letters \(other.codeLetters)"),
            clash.label,
        )
        try shot("letters-clash")

        // Letters of their own, a color, and Save.
        try require(lettersField.typeChecked(letters))
        try require(clash.waitForNonExistence(timeout: 5), "the warning stayed after the letters changed")
        app.buttons["clients.editor.color.lime"].tap()
        app.buttons["clients.editor.save"].tap()
        try require(name.waitForNonExistence(timeout: 15), "the client was not saved")
        let saved = try await api.clients()
        let added = try XCTUnwrap(saved.first { $0.codeLetters == letters }, "the new client is not on the server")
        XCTAssertEqual(added.name, "Uma Vale")
        XCTAssertEqual(added.color, "lime")

        // Their row reads "Client N"; the name shows on their page.
        try open("Client \(added.number)")
        let heading = app.staticTexts["clientPage.heading"]
        try require(heading.waitForExistence(timeout: 10))
        XCTAssertEqual(heading.label, "Client \(added.number) - Uma Vale - \(letters)")
        try shot("client-page")

        // The color can be changed.
        app.buttons["clientPage.edit"].tap()
        let cobalt = app.buttons["clients.editor.color.cobalt"]
        try require(cobalt.waitForExistence(timeout: 10), "the client's editor did not open")
        XCTAssertTrue(app.buttons["clients.editor.color.lime"].isSelected)
        cobalt.tap()
        app.buttons["clients.editor.save"].tap()
        try require(cobalt.waitForNonExistence(timeout: 15), "the color was not saved")
        let afterEdit = try await api.clients()
        let recolored = try XCTUnwrap(afterEdit.first { $0.id == added.id })
        XCTAssertEqual(recolored.color, "cobalt")
        XCTAssertEqual(recolored.number, added.number)
        try await setNextCode(of: added, with: api)
    }

    /// Their next code can be set in Edit client: the number alone is enough.
    private func setNextCode(of client: ClientsAPI.Client, with api: ClientsAPI) async throws {
        app.buttons["clientPage.edit"].tap()
        let nextCode = app.textFields["clients.editor.nextCode"]
        try require(scroll(to: nextCode), "Edit client has no next code")
        try require(nextCode.typeChecked("15"), "the next code could not be typed")
        try shot("next-code")
        app.buttons["clients.editor.save"].tap()
        try require(nextCode.waitForNonExistence(timeout: 15), "the next code was not saved")
        let after = try await api.clients()
        XCTAssertEqual(after.first { $0.id == client.id }?.nextCode, "\(client.codeLetters)015")
    }

    func testSortItemsToAClientTypeACodeAnotherItemHasAndCrossCheckEveryone() async throws {
        let stack = try E2EStack.fromEnvironment()
        let api = ClientsAPI(stack: stack)
        let taken = try await Set(api.clients().map(\.codeLetters))
        let client = try await api.createClient(name: "Ines Marsh", letters: ClientsAPI.freeLetters(avoiding: taken))
        let letters = client.codeLetters
        // Items made without an owner wait under "To sort", the newest first.
        let first = try await stack.seedReadyItem()
        let second = try await stack.seedReadyItem()
        let third = try await stack.seedReadyItem()
        try launch(signedInTo: stack)

        // Two items go to the client and take the next codes, in the order of the list.
        try open("To sort")
        let secondRow = app.buttons["clients.item.\(second.id)"]
        try require(secondRow.waitForExistence(timeout: 15), "the seeded items are not under To sort")
        secondRow.tap()
        app.buttons["clients.item.\(first.id)"].tap()
        XCTAssertTrue(secondRow.isSelected)
        try shot("to-sort")
        try move(to: client, typingCodes: false)
        try require(secondRow.waitForNonExistence(timeout: 15), "the moved items stayed under To sort")

        // The third goes without a code: the one the seller wrote down is typed. She ticks it and
        // taps Move while "2 items moved" is still up: the confirmation shows above Move, where
        // it does not take the tap (over Move it did; CI run 49663748254).
        app.buttons["clients.item.\(third.id)"].tap()
        try move(to: client, typingCodes: true)
        let field = app.textFields["clients.code.field.\(third.id)"]
        try require(field.waitForExistence(timeout: 15), "the codes were not asked for after the move")
        try await requireCode("\(letters)001", of: second.id, api)
        try await requireCode("\(letters)002", of: first.id, api)

        // A code another item has is refused with a warning.
        try require(field.typeChecked("\(letters)001"))
        app.buttons["clients.code.save.\(third.id)"].tap()
        let clash = app.descendants(matching: .any)["clients.code.clash"]
        try require(clash.waitForExistence(timeout: 10), "no warning for a code another item has")
        try require(clash.label.contains("Another item already has the code \(letters)001"), clash.label)
        try shot("code-clash")

        // A code of its own is stored the one way: "XX 7" is XX007.
        try require(field.typeChecked("\(letters) 7"))
        app.buttons["clients.code.save.\(third.id)"].tap()
        try require(waitForValue(of: field, "\(letters)007"), "the typed code was not saved")
        try await requireCode("\(letters)007", of: third.id, api)
        app.buttons["clients.codes.done"].tap()
        // Nothing may be left to sort now, and the page still stands until the seller leaves it.
        XCTAssertTrue(app.staticTexts["clientPage.heading"].exists)

        try crossCheckEveryone(client)

        // The client's own page says them as two numbers, in the server's words.
        try open("Client \(client.number)")
        let subtitle = app.staticTexts["clientPage.subtitle"]
        try require(subtitle.waitForExistence(timeout: 10))
        XCTAssertEqual(subtitle.label, "3 for sale, 0 sold")
        try shot("client-items")
    }

    // MARK: Steps

    /// Launches the app signed in to the stack, with `environment` added to the launch's own, and
    /// waits for Today: its count of cards, or "You're all caught up" where the stack's account
    /// has nothing to do (a test run alone, on a fresh stack).
    func launch(signedInTo stack: E2EStack, environment: [String: String] = [:]) throws {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ].merging(environment) { _, added in added }
        app.launchQuietly()
        try require(app.waitForToday(), "Today did not load")
    }

    /// Opens one of the clients rows ("Everyone", "Client 3", "To sort"): the sidebar's on an
    /// iPad, and on an iPhone the row of Settings > Business > Clients.
    func open(_ row: String) throws {
        if isPad {
            let button = app.otherElements["sidebar"].buttons[row]
            try require(button.waitForExistence(timeout: 15), "no \(row) in the sidebar")
            button.tap()
            return
        }
        if let openPage {
            try require(app.goBack(from: openPage), "could not go back from \(openPage)")
        } else {
            app.buttons["settings.open"].firstMatch.tap()
            let clients = app.buttons["settings.business.clients"]
            try require(scroll(to: clients), "no Clients row in Settings")
            clients.tap()
        }
        let button = app.buttons["clients.list.\(row)"]
        try require(button.waitForExistence(timeout: 15), "no \(row) in the clients list")
        button.tap()
        try require(app.navigationBars[row].waitForExistence(timeout: 10), "the \(row) page did not open")
        openPage = row
    }

    /// Moves the ticked items to `client`, with the client's next codes or to type them after.
    private func move(to client: ClientsAPI.Client, typingCodes: Bool) throws {
        app.buttons["clients.sort.move"].tap()
        // The sheet's rows scroll under the bar that holds Move, and a tap on a row there lands
        // on Move (an iPad's sheet is short enough for it): each is brought clear of the bar first.
        let confirm = app.buttons["clients.move.confirm"]
        let destination = app.buttons["clients.move.client-\(client.number)"]
        try require(scroll(to: destination), "the client is not offered as a destination")
        destination.scrollClear(of: confirm, in: app)
        destination.tap()
        if typingCodes {
            let typed = app.buttons["clients.move.codes.typed"]
            try require(scroll(to: typed), "no way to type the codes after the move")
            typed.scrollClear(of: confirm, in: app)
            typed.tap()
        }
        confirm.tap()
        try require(destination.waitForNonExistence(timeout: 15), "the move did not finish")
    }

    /// Everyone lines the client's three items up by code, under the client's number and name.
    private func crossCheckEveryone(_ client: ClientsAPI.Client) throws {
        let letters = client.codeLetters
        try open("Everyone")
        let group = app.descendants(matching: .any)["clients.everyone.Client \(client.number)"]
        try require(scroll(to: group), "the client has no group under Everyone")
        XCTAssertTrue(group.label.contains("Client \(client.number) - Ines Marsh"), group.label)
        for code in ["001", "002", "007"] {
            let row = app.buttons["clients.item.\(letters)\(code)"]
            try require(scroll(to: row), "\(letters)\(code) is not under Everyone")
            XCTAssertTrue(row.label.hasPrefix("Client \(client.number), Ines Marsh, \(letters)\(code)"), row.label)
        }
        try shot("everyone")
    }

    private func requireCode(_ code: String, of itemID: String, _ api: ClientsAPI) async throws {
        let saved = try await api.item(id: itemID).clientCode
        try require(saved == code, "the item's code is \(saved ?? "none"), not \(code)")
    }

    /// Swipes up until `element` can be tapped: the lists build their rows as they scroll in.
    func scroll(to element: XCUIElement, swipes: Int = 12) -> Bool {
        app.scroll(to: element, swipes: swipes)
    }

    private func waitForValue(of element: XCUIElement, _ value: String, timeout: TimeInterval = 10) -> Bool {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", value),
            object: element,
        )
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    /// Saves the screen once it has settled, when the runner asks for screenshots.
    func shot(_ name: String, settle: TimeInterval = 1.5) throws {
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let directory = URL(filePath: path, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = "\(isPad ? "ipad" : "iphone")-clients-\(name).png"
        let screenshot = XCUIScreen.main.screenshot()
        try screenshot.pngRepresentation.write(to: directory.appending(path: file))
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = file
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// The clients API as the tests read and seed it, with the stack's own session.
struct ClientsAPI {
    struct Client: Decodable {
        let id: String
        let number: Int
        let name: String
        let codeLetters: String
        let color: String
        let nextCode: String
    }

    struct Item: Decodable {
        let clientCode: String?
        let ownership: String?
    }

    private struct ClientList: Decodable {
        let data: [Client]
    }

    private struct Suggestion: Decodable {
        let letters: String
    }

    let stack: E2EStack

    /// Four letters no client has: unlikely by chance, and checked against the clients read.
    static func freeLetters(avoiding taken: Set<String>) -> String {
        while true {
            let letters = String((0 ..< 4).compactMap { _ in "ABCDEFGHIJKLMNOPQRSTUVWXYZ".randomElement() })
            if !taken.contains(letters) {
                return letters
            }
        }
    }

    func clients() async throws -> [Client] {
        try await JSONDecoder().decode(ClientList.self, from: send("GET", "v1/clients", expecting: 200)).data
    }

    func createClient(name: String, letters: String) async throws -> Client {
        let body = try JSONSerialization.data(withJSONObject: ["name": name, "codeLetters": letters])
        return try await JSONDecoder().decode(
            Client.self,
            from: send("POST", "v1/clients", body: body, expecting: 201),
        )
    }

    func suggestedLetters(name: String) async throws -> String {
        let data = try await send("GET", "v1/client-code-letters", query: ["name": name], expecting: 200)
        return try JSONDecoder().decode(Suggestion.self, from: data).letters
    }

    func item(id: String) async throws -> Item {
        try await JSONDecoder().decode(Item.self, from: send("GET", "v1/items/\(id)", expecting: 200))
    }

    func send(
        _ method: String,
        _ path: String,
        query: [String: String] = [:],
        body: Data? = nil,
        expecting status: Int,
    ) async throws -> Data {
        var components = URLComponents(url: stack.apiURL.appending(path: path), resolvingAgainstBaseURL: false)
        if !query.isEmpty {
            components?.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        var request = try URLRequest(url: XCTUnwrap(components?.url))
        request.httpMethod = method
        request.setValue("Bearer \(stack.token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(UUID().uuidString, forHTTPHeaderField: "Idempotency-Key")
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, status, String(bytes: data, encoding: .utf8) ?? "")
        return data
    }
}

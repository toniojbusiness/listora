import XCTest

/// Client updates against the real API and worker (the local stack `make ios-test` starts,
/// docs/features/client-updates.md), on whatever simulator runs it, an iPhone or an iPad. The
/// stack seeds a client of its own who is due their weekly update: reachable by text and by
/// email, one item sold on estimated fees, two not listed yet that go back in ten days.
///
/// The simulator has neither Messages nor a mail account, and cannot send a text. So one test
/// runs with `LISTORA_SCRIPTED_COMPOSE`, whose stand-in sheet shows the message written and
/// addressed as Messages would, up to Send; the other runs on the simulator as it is, where the
/// screen says texting is not available and Copy and Mark as sent still work.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-updates-<screen>.png`.
@MainActor
final class ClientUpdatesUITests: XCTestCase {
    private let app = XCUIApplication()

    /// The simulator is an iPad, whose full-screen window has the sidebar. The test may ask what
    /// it drives; the app never does, it follows its window's width.
    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testADueUpdateOpensWrittenAndAddressedAndIsLoggedOnceSent() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedClientUpdate()
        try launch(signedInTo: stack, scriptedCompose: true)

        // Settings > Business > Client updates lists the client as due, with the update in a line.
        try openClientUpdates()
        let row = app.buttons["clientUpdates.row.\(seed.client.number)"]
        try require(scroll(to: row), "the seeded client is not in the list")
        try require(row.label.contains("Client \(seed.client.number)"), row.label)
        try require(row.label.contains("1 sold, about $32.00 owed"), row.label)
        try require(row.label.contains("Due "), row.label)
        try shot("list")
        row.tap()

        // The update, written: what sold, the share as an estimate, what is due back; a text first.
        try require(app.navigationBars["Update"].waitForExistence(timeout: 10), "the update did not open")
        try requireLabel(of: "clientUpdate.due", contains: "Due ")
        try requireLabel(of: "clientUpdate.words", contains: "Hi Dana, here's this week's update on your items.")
        try requireLabel(of: "clientUpdate.words", contains: "- \(seed.soldTitle), $100.00")
        try requireLabel(of: "clientUpdate.words", contains: "Your share so far: about $32.00")
        try requireLabel(of: "clientUpdate.words", contains: "Due back soon: 2 items on ")
        try requireLabel(of: "clientUpdate.to", contains: seed.phone)
        try require(element("clientUpdate.estimated").exists, "the estimate is not flagged")
        try shot("update-text")

        // Open text: the message is addressed to the client and holds the same words. Closing it
        // logs nothing.
        let open = app.buttons["clientUpdate.open"]
        try require(scroll(to: open), "no way to open the text")
        try require(open.label.contains("Open text"), open.label)
        open.tap()
        try requireLabel(of: "compose.to", contains: seed.phone)
        try requireLabel(of: "compose.body", contains: "- \(seed.soldTitle), $100.00")
        try shot("compose-text")
        app.buttons["compose.cancel"].tap()
        try require(element("compose.body").waitForNonExistence(timeout: 10), "the message did not close")
        var saved = try await stack.clientUpdate(clientID: seed.client.id)
        try require(saved.sent.count == 1, "closing the message logged it as sent")
        try require(saved.due.due, "closing the message settled the due update")

        // Sent: logged by text for today, and no longer due.
        open.tap()
        try require(app.buttons["compose.send"].waitForExistence(timeout: 10), "the message did not open again")
        app.buttons["compose.send"].tap()
        try requireLabel(of: "clientUpdate.due", contains: "Next due ")
        saved = try await stack.clientUpdate(clientID: seed.client.id)
        try require(saved.sent.count == 2, "the server has \(saved.sent.count) lines in the log")
        try require(saved.sent.first?.via == "text", "the server logged it \(saved.sent.first?.via ?? "nowhere")")
        try require(!saved.due.due, "the server still has the update due")
        let latest = element("clientUpdate.sent.0")
        try require(scroll(to: latest), "the sent log does not show the update")
        try shot("sent")

        try await chooseEmail(for: seed, on: stack)
    }

    func testWithoutMessagesTheScreenSaysSoAndCopyAndMarkAsSentWork() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedClientUpdate()
        try launch(signedInTo: stack, scriptedCompose: false)

        // The client's page has the update's section: due, the update in a line, the last one sent.
        try openPage(ofClient: seed.client.number)
        let send = app.buttons["clientUpdate.send"]
        try require(
            scroll(to: send),
            "the client's page has no update section (Send update exists: \(send.exists), "
                + "at \(send.exists ? "\(send.frame)" : "nowhere"))",
        )
        try requireLabel(of: "clientUpdate.summary", contains: "1 sold, about $32.00 owed")
        try requireLabel(of: "clientUpdate.lastSent", contains: "by text")
        try shot("client-page")
        send.tap()
        try require(app.navigationBars["Update"].waitForExistence(timeout: 10), "the update did not open")

        // The simulator cannot text: the screen says so, and does not offer to open one.
        let way = element("clientUpdate.way")
        try require(scroll(to: way), "the screen does not say how the update can be sent")
        try require(way.label.contains("can't send texts"), way.label)
        try require(way.label.contains("Copy still works"), way.label)
        let open = app.buttons["clientUpdate.open"]
        try require(open.exists && !open.isEnabled, "a text is offered on a device that cannot send one")
        try shot("no-texting")

        // Copy always works, and copying is not sending.
        let copy = app.buttons["clientUpdate.copy"]
        try require(scroll(to: copy), "no Copy")
        copy.tap()
        try requireLabel(of: "toast", contains: "Copied")
        var saved = try await stack.clientUpdate(clientID: seed.client.id)
        try require(saved.sent.count == 1, "copying logged the update as sent")

        // Mark as sent logs it as sent another way; Undo takes it off again.
        let markSent = app.buttons["clientUpdate.markSent"]
        try require(scroll(to: markSent), "no Mark as sent")
        markSent.tap()
        let latest = element("clientUpdate.sent.0")
        try require(scroll(to: latest), "the sent log is not shown")
        try requireLabel(of: "clientUpdate.sent.0", contains: "another way")
        saved = try await stack.clientUpdate(clientID: seed.client.id)
        try require(saved.sent.first?.via == "other", "the server logged it \(saved.sent.first?.via ?? "nowhere")")
        try require(!saved.due.due, "the server still has the update due")
        try shot("marked-sent")

        let undo = app.buttons["clientUpdate.sent.undo"]
        try require(scroll(to: undo), "no Undo on the latest line")
        undo.tap()
        try requireLabel(of: "clientUpdate.sent.0", contains: "by text")
        saved = try await stack.clientUpdate(clientID: seed.client.id)
        try require(saved.sent.count == 1, "the server still has \(saved.sent.count) lines in the log")
        try require(saved.due.due, "the server has the update settled after Undo")
    }

    // MARK: Steps

    /// Email is kept as the client's way, with its subject and their address.
    private func chooseEmail(for seed: ClientUpdateSeed, on stack: E2EStack) async throws {
        let email = app.buttons["clientUpdate.channel.email"]
        try require(scroll(to: email, backUp: true), "no Email choice")
        email.tap()
        try requireLabel(of: "clientUpdate.to", contains: seed.email)
        try requireLabel(of: "clientUpdate.subject", contains: "Update on your items, ")
        // "Thanks!" from a seller with no name on their profile, "Thanks," and the name otherwise.
        try requireLabel(of: "clientUpdate.words", contains: "Thanks")
        try shot("update-email")
        let saved = try await stack.clientUpdate(clientID: seed.client.id)
        try require(saved.channel == "email", "the server kept \(saved.channel ?? "no way") as the client's way")
    }

    private func launch(signedInTo stack: E2EStack, scriptedCompose: Bool) throws {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        if scriptedCompose {
            app.launchEnvironment["LISTORA_SCRIPTED_COMPOSE"] = "1"
        }
        app.launchQuietly()
        let frame = isPad ? app.otherElements["sidebar"] : app.tabRail
        try require(frame.waitForExistence(timeout: 15), "the app did not open signed in")
    }

    /// Settings, from the sidebar in a wide window and from Today's avatar in a narrow one.
    private func openSettings() throws {
        if isPad {
            app.buttons["sidebar.settings"].tap()
        } else {
            let avatar = app.buttons["settings.open"].firstMatch
            try require(avatar.waitForExistence(timeout: 10), "no way into Settings")
            avatar.tap()
        }
        try require(app.navigationBars["Settings"].waitForExistence(timeout: 10), "Settings did not open")
    }

    /// Settings > Business > Client updates.
    private func openClientUpdates() throws {
        try openSettings()
        let updates = app.buttons["settings.business.clientUpdates"]
        try require(scroll(to: updates), "Settings > Business has no Client updates row")
        updates.tap()
        try require(app.navigationBars["Client updates"].waitForExistence(timeout: 10), "Client updates did not open")
        try require(element("clientUpdates.heading").waitForExistence(timeout: 15), "Client updates did not load")
    }

    /// A client's page: the sidebar's row on an iPad, and on an iPhone the row of Settings >
    /// Business > Clients.
    private func openPage(ofClient number: Int) throws {
        let row = "Client \(number)"
        if isPad {
            let sidebar = app.otherElements["sidebar"]
            let button = sidebar.buttons[row]
            try require(app.scroll(to: button, in: sidebar), "no \(row) in the sidebar")
            button.tap()
            return
        }
        try openSettings()
        let clients = app.buttons["settings.business.clients"]
        try require(scroll(to: clients), "Settings > Business has no Clients row")
        clients.tap()
        let button = app.buttons["clients.list.\(row)"]
        try require(scroll(to: button), "no \(row) in the clients list")
        button.tap()
        try require(app.navigationBars[row].waitForExistence(timeout: 10), "the \(row) page did not open")
    }

    // MARK: Reading the screen

    /// Scrolls until `target` can be tapped, down the screen or with `backUp` towards its top;
    /// false when it never can.
    private func scroll(to target: XCUIElement, backUp: Bool = false) -> Bool {
        app.scroll(to: target, down: backUp)
    }

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    private func label(of identifier: String) -> String {
        let found = element(identifier)
        return found.exists ? found.label : ""
    }

    /// Waits for the element's label to contain `text`: the words follow the server's answer.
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

    /// Keeps the screen in the result bundle, and saves it where the runner asks for screenshots.
    private func shot(_ name: String, settle: TimeInterval = 1) throws {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let screenshot = XCUIScreen.main.screenshot()
        let file = "\(isPad ? "ipad" : "iphone")-updates-\(name).png"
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

/// What the stack's `POST /client-updates/client` seeds (packages/e2e, `seedClientUpdate`).
private struct ClientUpdateSeed: Decodable {
    struct Client: Decodable {
        let id: String
        let number: Int
        let name: String
        let codeLetters: String
    }

    let client: Client
    let phone: String
    let email: String
    let soldTitle: String
}

/// A client's update as the server has it (`getClientUpdate`).
private struct ClientUpdateBody: Decodable {
    struct Due: Decodable {
        let due: Bool
    }

    struct Sent: Decodable {
        let via: String
    }

    let due: Due
    let channel: String?
    let sent: [Sent]
}

extension E2EStack {
    /// A client of its own who is due their weekly update.
    fileprivate func seedClientUpdate() async throws -> ClientUpdateSeed {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: "client-updates/client"))
        request.httpMethod = "POST"
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(ClientUpdateSeed.self, from: data)
    }

    /// The client's update, as the server has it now.
    fileprivate func clientUpdate(clientID: String) async throws -> ClientUpdateBody {
        var request = URLRequest(
            url: apiURL
                .appending(path: "v1/client-updates/\(clientID)")
                .appending(queryItems: [URLQueryItem(name: "timeZone", value: TimeZone.current.identifier)]),
        )
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(ClientUpdateBody.self, from: data)
    }
}

import CryptoKit
import Network
import XCTest

/// Drives a build that finds its server (docs/features/server-discovery.md) on the simulator. A
/// Dev build is told to find its server like the release build, from a file this test serves and
/// signs with its own key: before any file the app shows "Listora is being set up", a tampered
/// file changes nothing, a good one opens the sign-in with its notice, and the kept file opens it
/// again on the next launch with the address down.
@MainActor
final class ServerSetupUITests: XCTestCase {
    private let app = XCUIApplication()
    private var server: SettingsFileServer?
    /// A key of this test only, from a fixed seed: no private key is kept in the repository.
    private let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: Data(repeating: 21, count: 32))

    override func setUp() async throws {
        continueAfterFailure = false
        let server = try SettingsFileServer()
        try server.start()
        self.server = server
    }

    override func tearDown() async throws {
        server?.stop()
    }

    private func launch(startsEmpty: Bool) throws {
        let server = try XCTUnwrap(server)
        let key = try XCTUnwrap(key)
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": startsEmpty ? "1" : "0",
            "LISTORA_SERVER_DISCOVERY_URL": server.fileURL,
            "LISTORA_SERVER_DISCOVERY_KEY": key.publicKey.rawRepresentation.base64EncodedString(),
            "LISTORA_SERVER_DISCOVERY_RESET": startsEmpty ? "1" : "0",
        ]
        app.launchQuietly()
    }

    /// A settings file as the tool signs it (scripts/app-config/settings.ts).
    private func signedFile(sequence: Int, notice: String) throws -> Data {
        let key = try XCTUnwrap(key)
        let payload = try JSONSerialization.data(withJSONObject: [
            "sequence": sequence,
            "apiBaseURL": "https://api.listora.invalid",
            "signIn": ["region": "us-east-1", "userPoolId": "us-east-1_UiTest1", "clientId": "uitestclient"],
            "notice": notice,
        ] as [String: Any])
        let format = "listora-app-config/1"
        let signature = try key.signature(for: Data("\(format)\n".utf8) + payload)
        return try JSONSerialization.data(withJSONObject: [
            "format": format,
            "payload": payload.base64EncodedString(),
            "signature": signature.base64EncodedString(),
        ])
    }

    private var setupMessage: XCUIElement {
        app.staticTexts["setup.message"]
    }

    private func checkAgain() {
        let button = app.buttons["setup.checkAgain"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        button.tap()
    }

    func testSetupScreenUntilASignedFileIsPublishedThenTheKeptFileOpensTheSignIn() throws {
        let server = try XCTUnwrap(server)
        try launch(startsEmpty: true)

        // Nothing is published: a calm screen, no sign-in, no tabs, no alert.
        XCTAssertTrue(app.staticTexts["setup.title"].waitForExistence(timeout: 15))
        XCTAssertEqual(app.staticTexts["setup.title"].label, "Listora is being set up.")
        XCTAssertEqual(setupMessage.label, "Check again soon.")
        XCTAssertFalse(app.textFields["signIn.email"].exists)
        XCTAssertFalse(app.tabRail.exists)
        XCTAssertEqual(app.alerts.count, 0)

        checkAgain()
        let notReady = NSPredicate(format: "label == %@", "Not ready yet. Check again in a little while.")
        XCTAssertTrue(setupMessage.wait(for: notReady, timeout: 10), setupMessage.label)

        // A file changed after it was signed is ignored.
        let good = try signedFile(sequence: 5, notice: "Welcome. Sign in with your email.")
        var envelope = try XCTUnwrap(JSONSerialization.jsonObject(with: good) as? [String: Any])
        let other = try signedFile(sequence: 6, notice: "Not from Listora.")
        envelope["payload"] = try XCTUnwrap(JSONSerialization.jsonObject(with: other) as? [String: Any])["payload"]
        try server.serve(JSONSerialization.data(withJSONObject: envelope))
        let fetches = server.fetches
        checkAgain()
        XCTAssertTrue(server.waitForFetch(after: fetches), "the app did not look again")
        XCTAssertTrue(app.staticTexts["setup.title"].exists, "a tampered file must not open the app")
        XCTAssertFalse(app.textFields["signIn.email"].exists)

        // The signed file opens the sign-in, with its notice.
        server.serve(good)
        checkAgain()
        XCTAssertTrue(app.textFields["signIn.email"].waitForExistence(timeout: 10), "no sign-in")
        XCTAssertFalse(app.staticTexts["setup.title"].exists)
        let notice = app.descendants(matching: .any)["signIn.serverNotice"]
        XCTAssertTrue(notice.waitForExistence(timeout: 5))
        XCTAssertTrue(notice.label.contains("Welcome. Sign in with your email."), notice.label)

        // The next launch, with the address down: the kept file opens the sign-in at once.
        app.terminate()
        server.serve(nil)
        try launch(startsEmpty: false)
        XCTAssertTrue(app.textFields["signIn.email"].waitForExistence(timeout: 15), "the kept file was not used")
        XCTAssertFalse(app.staticTexts["setup.title"].exists)
    }
}

extension XCUIElement {
    /// Waits until the element matches `predicate`.
    fileprivate func wait(for predicate: NSPredicate, timeout: TimeInterval) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: self)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }
}

/// A tiny HTTP server inside the UI test runner that serves one settings file, or 404 while there
/// is none. The simulator shares the Mac's loopback interface, so the app reaches it there.
private final class SettingsFileServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "SettingsFileServer")
    private var file: Data?
    private var served = 0
    private var startFailure: NWError?
    private var port: UInt16 = 0

    var fileURL: String {
        "http://127.0.0.1:\(port)/prod.json"
    }

    /// How many requests have been answered.
    var fetches: Int {
        queue.sync { served }
    }

    init() throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
    }

    func start() throws {
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                ready.signal()
            case let .failed(error):
                self?.startFailure = error
                ready.signal()
            default:
                break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            self?.answer(connection)
        }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 10) == .success else { throw SettingsFileServerError.notReady }
        if let failure = queue.sync(execute: { startFailure }) {
            throw failure
        }
        port = listener.port?.rawValue ?? 0
    }

    func stop() {
        listener.cancel()
    }

    /// What the address serves from now on; nil answers 404.
    func serve(_ file: Data?) {
        queue.sync { self.file = file }
    }

    /// Waits for a request after the first `count`.
    func waitForFetch(after count: Int, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while fetches <= count, Date() < deadline {
            Thread.sleep(forTimeInterval: 0.1)
        }
        return fetches > count
    }

    private func answer(_ connection: NWConnection) {
        connection.start(queue: queue)
        receive(on: connection, buffer: Data())
    }

    private func receive(on connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            let buffer = buffer + (data ?? Data())
            if buffer.range(of: Data("\r\n\r\n".utf8)) != nil {
                served += 1
                connection.send(content: response(), completion: .contentProcessed { _ in connection.cancel() })
            } else if isComplete || error != nil {
                connection.cancel()
            } else {
                receive(on: connection, buffer: buffer)
            }
        }
    }

    private func response() -> Data {
        let body = file ?? Data()
        let status = file == nil ? "404 Not Found" : "200 OK"
        let head = "HTTP/1.1 \(status)\r\nContent-Type: application/json\r\n"
            + "Content-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        return Data(head.utf8) + body
    }
}

private enum SettingsFileServerError: Error {
    case notReady
}

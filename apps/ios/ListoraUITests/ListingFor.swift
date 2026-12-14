import XCTest

extension E2EStack {
    /// Whether the account has a client (`listClients`): Add Item then waits to be told whose
    /// the next items are.
    func hasClients() async throws -> Bool {
        var request = URLRequest(url: apiURL.appending(path: "v1/clients"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        let body = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let clients = try XCTUnwrap(body?["data"] as? [Any], "the clients list has no data")
        return !clients.isEmpty
    }
}

@MainActor
extension XCUIApplication {
    /// On Add Item, says the items about to be added are the seller's own, where the account
    /// has clients and Add Item waits for that choice (docs/features/batch.md, "Listing for").
    /// The stack's account is shared by every test of a run, so it has clients once a test that
    /// makes one has run: a test that adds the seller's own items says so, as she would, and
    /// then passes whichever tests ran before it.
    func listAsMyOwn(in stack: E2EStack) async throws {
        guard try await stack.hasClients() else { return }
        let bar = buttons["addItem.listingFor"]
        XCTAssertTrue(bar.waitForExistence(timeout: 20), "the account has clients and Add Item has no Listing for bar")
        if bar.label.contains("My own") {
            return
        }
        bar.tap()
        let own = buttons["listingFor.own"]
        XCTAssertTrue(own.waitForExistence(timeout: 10), "the Listing for choice never opened")
        own.tap()
        buttons["listingFor.done"].tap()
        XCTAssertTrue(bar.wait(until: NSPredicate(format: "label CONTAINS 'My own'")), "Listing for says \(bar.label)")
    }
}

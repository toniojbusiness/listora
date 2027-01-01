import XCTest

/// A client's signed agreement against the local stack (docs/features/clients.md, "The signed
/// agreement"): the plain row to add one, the notice to cover bank and ID numbers, two pages
/// added and saved, the agreement looked at full screen, replaced by one page, and removed. The
/// pages are the bundled fixture photos (`LISTORA_FIXTURE_PHOTOS`), so the system's photo picker
/// is not driven; the client is invented, and made for the test.
extension ClientsUITests {
    func testAddASignedAgreementViewItReplaceItAndRemoveIt() async throws {
        let stack = try E2EStack.fromEnvironment()
        let api = ClientsAPI(stack: stack)
        let taken = try await Set(api.clients().map(\.codeLetters))
        let client = try await api.createClient(name: "Wren Abbot", letters: ClientsAPI.freeLetters(avoiding: taken))
        try launchWithFixturePhotos(signedInTo: stack)

        // A client without one shows a plain row, and nothing else about it.
        try open("Client \(client.number)")
        let add = app.buttons["clientPage.agreement.add"]
        try require(scroll(to: add), "no Add signed agreement row on the client's page")
        XCTAssertEqual(add.label, "Add signed agreement")
        try shot("agreement-none")

        // The add screen says once to cover bank and ID numbers; nothing saves without a page.
        add.tap()
        let notice = app.descendants(matching: .any)["agreement.draft.notice"]
        try require(notice.waitForExistence(timeout: 10), "the add screen did not open")
        XCTAssertTrue(notice.label.contains("cover or leave out any bank, card, or ID numbers"), notice.label)
        let save = app.buttons["agreement.draft.save"]
        XCTAssertFalse(save.isEnabled, "Save is on with no page")
        try addFixturePages()
        try shot("agreement-draft")
        save.tap()

        // Saved: the page says how many pages are kept, and the server has them.
        let summary = app.descendants(matching: .any)["clientPage.agreement.summary"]
        try require(summary.waitForExistence(timeout: 30), "the agreement was not saved")
        XCTAssertTrue(summary.label.hasPrefix("2 pages"), summary.label)
        let first = try await api.agreementPageIDs(of: client.id)
        XCTAssertEqual(first.count, 2)
        try shot("agreement-kept")

        try viewBothPages()

        // Replaced by one page: the old pages are gone from the server.
        app.buttons["clientPage.agreement.replace"].tap()
        try require(app.navigationBars["Replace signed agreement"].waitForExistence(timeout: 10))
        try addFixturePages()
        app.buttons["agreement.draft.remove.2"].tap()
        let count = app.staticTexts["agreement.draft.count"]
        XCTAssertEqual(count.label, "1 of 6 pages")
        save.tap()
        try require(save.waitForNonExistence(timeout: 30), "the replacement was not saved")
        XCTAssertTrue(summary.label.hasPrefix("1 page"), summary.label)
        let second = try await api.agreementPageIDs(of: client.id)
        XCTAssertEqual(second.count, 1)
        XCTAssertTrue(Set(second).isDisjoint(with: first), "a page of the old agreement was kept")

        // Removed, after asking: the plain row is back, and the server keeps nothing.
        app.buttons["clientPage.agreement.remove"].tap()
        try require(app.textFields["removal.word"].waitForExistence(timeout: 5), "Remove did not ask first")
        try shot("agreement-remove")
        try require(
            app.confirmRemoval("clientPage.agreement.confirmRemove"),
            "the agreement's removal was not confirmed",
        )
        try require(add.waitForExistence(timeout: 15), "the agreement was not removed")
        let last = try await api.agreementPageIDs(of: client.id)
        XCTAssertTrue(last.isEmpty)
    }

    /// Looked at full screen, a page at a time.
    private func viewBothPages() throws {
        app.buttons["clientPage.agreement.view"].tap()
        let title = app.staticTexts["agreement.viewer.title"]
        let page1 = app.descendants(matching: .any)["agreement.viewer.page.1"]
        try require(page1.waitForExistence(timeout: 20), "the agreement did not open")
        XCTAssertEqual(title.label, "Page 1 of 2")
        try shot("agreement-viewer")
        page1.swipeLeft()
        try require(
            app.descendants(matching: .any)["agreement.viewer.page.2"].waitForExistence(timeout: 10),
            "the second page did not show",
        )
        XCTAssertEqual(title.label, "Page 2 of 2")
        app.buttons["agreement.viewer.done"].tap()
        try require(page1.waitForNonExistence(timeout: 10), "the viewer did not close")
    }

    /// The bundled photos stand in for pages of an agreement.
    private func launchWithFixturePhotos(signedInTo stack: E2EStack) throws {
        let fixtures = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Fixtures", withExtension: nil))
        try launch(signedInTo: stack, environment: ["LISTORA_FIXTURE_PHOTOS": fixtures.path(percentEncoded: false)])
    }

    /// "Choose photos" adds the first two fixture photos as pages.
    private func addFixturePages() throws {
        let photos = app.buttons["agreement.draft.photos"]
        try require(scroll(to: photos), "no Choose photos on the add screen")
        photos.tap()
        let second = app.descendants(matching: .any)["agreement.draft.page.2"]
        try require(second.waitForExistence(timeout: 10), "the pages were not added")
        XCTAssertEqual(app.staticTexts["agreement.draft.count"].label, "2 of 6 pages")
    }
}

extension ClientsAPI {
    /// The ids of the pages of a client's agreement, in order.
    func agreementPageIDs(of clientID: String) async throws -> [String] {
        let data = try await send("GET", "v1/clients/\(clientID)/agreement", expecting: 200)
        return try JSONDecoder().decode(AgreementAnswer.self, from: data).pages.map(\.id)
    }
}

private struct AgreementAnswer: Decodable {
    let pages: [AgreementPageAnswer]
}

private struct AgreementPageAnswer: Decodable {
    let id: String
}

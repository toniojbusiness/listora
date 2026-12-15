import XCTest

/// Two people use one device (docs/features/phone-execution.md, "One device, several
/// accounts"): the first signs out and the second signs in with the app still open. Listora
/// knows a device per account, so the app registers the device for whoever is signed in now.
/// Before it did, the second person's link was refused ("Listora does not know this iPhone
/// yet") until they closed the app and opened it again.
extension PhoneExecutionUITests {
    func testAnotherAccountSigningInOnTheOpenAppLinksDepop() async throws {
        let stack = try await freshStack()
        // The first account, signed in as the app opens: its Depop links and is checked here, so
        // Listora knows this device for it.
        launch(stack, reset: true)
        openLinkAccounts()
        try await link()

        // They sign out, and someone else signs in with the code Listora emailed them. The app
        // stays open throughout. The second account is new in every run, so the Depop it links
        // leaves no work for a later test's account.
        try signOutFromLinkAccounts()
        try await signIn(as: "second-\(UUID().uuidString.prefix(8).lowercased())@listora.test", stack)

        // Nothing of the first account shows, and their own Depop links and is checked here.
        openLinkAccounts()
        let status = element("linkAccounts.status.depop")
        try require(status.label == "Not linked", "Depop shows \(status.label) to the second account")
        try await link(waitForLinked: false)
        let refusal = element("linkAccounts.error.depop")
        try await waitFor("the second account's Depop to link, or Listora to refuse it", timeout: 120) {
            status.label == "Linked" || refusal.exists
        }
        try require(!refusal.exists, "the link was refused: \(refusal.exists ? refusal.label : "")")
        try require(status.label == "Linked", "Depop shows \(status.label)\n\(app.debugDescription)")
        let runsHere = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label == %@", "Runs on this \(XCUIApplication.deviceName)"),
            object: element("linkAccounts.runsOn.depop"),
        )
        await fulfillment(of: [runsHere], timeout: 60)
        snapshot("1-second-account-linked-on-the-open-app")

        // The first account's Depop is as they left it: linked, and this device's to run.
        let first = try await stack.marketplaceSession("depop")
        XCTAssertEqual(first.status, "linked")
        XCTAssertEqual(first.execution?.location, "phone")
    }

    /// From the Link accounts screen: back to Settings, and Sign out, to the welcome screen.
    private func signOutFromLinkAccounts() throws {
        try require(app.goBack(from: "Link accounts"), "Link accounts did not close\n\(app.debugDescription)")
        // Sign out is near the bottom of Settings, which builds only the rows on screen.
        let signOut = app.buttons["signIn.signOut"]
        for _ in 0 ..< 8 where !(signOut.exists && signOut.isHittable) {
            app.collectionViews.firstMatch.swipeUp()
        }
        try require(signOut.exists && signOut.isHittable, "no Sign out\n\(app.debugDescription)")
        signOut.tap()
        try require(
            element("signIn.welcome").waitForExistence(timeout: 20),
            "signing out did not show the welcome screen\n\(app.debugDescription)",
        )
    }

    /// From the welcome screen: the email, then the code Listora "emailed" (the dev sign-in's,
    /// read from the stack), to the tabs.
    private func signIn(as email: String, _ stack: E2EStack) async throws {
        let field = app.textFields["signIn.email"]
        try require(field.waitForExistence(timeout: 10), "no email field\n\(app.debugDescription)")
        try require(field.typeChecked(email), "the email field holds \(field.value ?? "nothing")")
        app.buttons["signIn.continue"].tap()
        let code = app.textFields["signIn.code"]
        try require(code.waitForExistence(timeout: 30), "no code screen\n\(app.debugDescription)")
        try await code.typeText(stack.signInCode(for: email))
        app.buttons["signIn.signIn"].tap()
        // A first sign-in shows the getting-started guide over the app.
        let skip = app.buttons["gettingStarted.skip"]
        if skip.waitForExistence(timeout: 20) {
            skip.tap()
        }
        try require(
            app.buttons["settings.open"].waitForExistence(timeout: 30),
            "signing in did not show the app\n\(app.debugDescription)",
        )
    }
}

/// A marketplace session as the API reports it (`getMarketplaceSession`).
struct MarketplaceSessionBody: Decodable {
    struct Execution: Decodable {
        let location: String
    }

    let status: String
    let execution: Execution?
}

extension E2EStack {
    /// The newest one-time code the API's dev sign-in printed for `email`, as their email would
    /// show it (`GET /dev/sign-in-code`); asked again until the API printed one.
    func signInCode(for email: String) async throws -> String {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var url = base.appending(path: "dev/sign-in-code")
        url.append(queryItems: [URLQueryItem(name: "email", value: email)])
        for _ in 0 ..< 30 {
            let (data, response) = try await URLSession.shared.data(from: url)
            if (response as? HTTPURLResponse)?.statusCode == 200,
               let code = try? JSONDecoder().decode([String: String].self, from: data)["code"]
            {
                return code
            }
            try await Task.sleep(for: .seconds(1))
        }
        throw RequirementFailed(description: "the API printed no sign-in code for \(email)")
    }

    /// The marketplace's session as the stack's seller has it (`getMarketplaceSession`).
    func marketplaceSession(_ marketplace: String) async throws -> MarketplaceSessionBody {
        var request = URLRequest(url: apiURL.appending(path: "v1/marketplace-sessions/\(marketplace)"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(MarketplaceSessionBody.self, from: data)
    }
}

import UIKit
import XCTest

/// Depop runs on this iPhone (docs/features/phone-execution.md), against the local stack: the
/// app links Depop on the stack's fake Depop site, and the stack hands this phone the work of
/// that marketplace. The app's runtime runs each step in an off-screen web view in the seller's
/// own session; the server decides every result from what the phone reports.
@MainActor
final class PhoneExecutionUITests: XCTestCase {
    let app = XCUIApplication()
    private var stack: E2EStack?

    override func setUp() async throws {
        continueAfterFailure = false
    }

    /// Depop is unlinked again: a test that ends early leaves no Depop work for this phone, which
    /// a later test's fresh app, with no Depop session, would meet as Depop's sign-in page and
    /// hand to the seller over its screen.
    override func tearDown() async throws {
        try await stack?.clearDepopChecks()
        try await stack?.unlink("depop")
    }

    /// Keeps a screenshot in the test results, for reviewing the screens.
    func snapshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier].firstMatch
    }

    func testLinksDepopAndChecksTheSessionOnThisIPhone() async throws {
        let stack = try await freshStack()
        launch(stack, reset: true)
        openLinkAccounts()

        try await link()

        // The check ran here, so the row says so, and nothing asks to sign in again. The first
        // sale check waits for the phone too, until the phone has run it.
        let runsOn = element("linkAccounts.runsOn.depop")
        let ranEverything = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label == %@", "Runs on this \(XCUIApplication.deviceName)"),
            object: runsOn,
        )
        await fulfillment(of: [ranEverything], timeout: 60)
        XCTAssertFalse(app.buttons["linkAccounts.checkAgain.depop"].exists)
        snapshot("1-linked-on-this-iphone")
    }

    /// Depop emails a sign-in link. Tapped in the email it would sign in the phone's browser, so
    /// the seller copies it and pastes it into Listora's sign-in page, where it signs in and the
    /// session lands in Listora.
    func testLinksDepopWithTheSignInLinkItEmailedPastedIntoListora() async throws {
        let stack = try await freshStack()
        launch(stack, reset: true)
        openLinkAccounts()

        app.buttons["linkAccounts.link.depop"].tap()
        XCTAssertTrue(
            element("signIn.emailedLink").waitForExistence(timeout: 20),
            "no emailed link steps\n\(app.debugDescription)",
        )
        XCTAssertTrue(app.staticTexts["Depop emailed you a sign-in link?"].exists)
        XCTAssertEqual(
            element("signIn.emailedLinkSteps").label,
            "Don't tap it: it would sign you in to your browser, not Listora. "
                + "Press and hold the Depop link. If a preview opens, tap Hide preview, then Copy link. "
                + "Then come back and tap Paste sign-in link.",
        )
        XCTAssertTrue(app.staticTexts["Or press and hold the link, tap Share, then Listora."].exists)
        let web = app.webViews.firstMatch
        let email = web.textFields.element(boundBy: 1)
        XCTAssertTrue(email.waitForExistence(timeout: 20), "the sign-in page did not load\n\(app.debugDescription)")
        email.tap()
        email.typeText("e2e-seller@example.com\n")
        XCTAssertTrue(
            web.staticTexts["Check your email"].waitForExistence(timeout: 30),
            "the fake Depop emailed no link\n\(app.debugDescription)",
        )
        snapshot("1-emailed-link-steps")

        // A look-alike link is refused, and the page stays where it was.
        UIPasteboard.general.string = "https://notdepop.com/login/magic-link/?token=abc"
        pasteButton().tap()
        XCTAssertTrue(element("signIn.linkProblem").waitForExistence(timeout: 10))
        XCTAssertTrue(web.staticTexts["Check your email"].exists)

        // The seller copies the link in Depop's email and pastes it here.
        UIPasteboard.general.string = try await stack.depopSignInLink()
        pasteButton().tap()
        XCTAssertTrue(
            web.staticTexts["Selling hub"].waitForExistence(timeout: 30),
            "the emailed link did not sign in\n\(app.debugDescription)",
        )
        XCTAssertTrue(element("signIn.linkOpened").exists)
        XCTAssertFalse(element("signIn.linkProblem").exists)
        snapshot("2-signed-in-with-the-link")
        app.buttons["signIn.done"].tap()
        await waitForLinked()
        snapshot("3-linked")
    }

    /// The system's paste button on the sign-in page.
    private func pasteButton() -> XCUIElement {
        let byIdentifier = app.buttons["signIn.pasteLink"]
        return byIdentifier.waitForExistence(timeout: 5) ? byIdentifier : app.buttons["Paste"].firstMatch
    }

    func testHandsABotCheckToTheSellerAndGoesOnOnceTheyAreDone() async throws {
        let stack = try await freshStack()
        launch(stack, reset: true)
        openLinkAccounts()

        // Depop shows a bot check when the phone opens the selling hub to check the session.
        try await link(waitForLinked: false) {
            try await stack.injectDepopCheck(action: "health", type: "bot_check")
        }

        let banner = element("handOff.banner")
        XCTAssertTrue(banner.waitForExistence(timeout: 60), "no hand-off\n\(app.debugDescription)")
        XCTAssertTrue(app.staticTexts["Depop wants to check it's you"].exists)
        XCTAssertTrue(
            app.webViews.staticTexts["Please verify you are a human"].waitForExistence(timeout: 10),
            "the hand-off shows another page\n\(app.debugDescription)",
        )
        snapshot("1-bot-check-handed-off")

        // The seller completes the check themselves and taps Done; the run goes on from there.
        app.buttons["handOff.done"].tap()

        await waitForLinked()
        XCTAssertFalse(banner.exists)
        XCTAssertTrue(element("linkAccounts.runsOn.depop").label
            .hasPrefix("Runs on this \(XCUIApplication.deviceName)"))
        snapshot("2-linked-after-the-check")
    }

    func testListsAndEndsADepopListingFromThisIPhone() async throws {
        let stack = try await freshStack()
        launch(stack, reset: true)
        openLinkAccounts()
        try await link()
        app.terminate()

        // With the app closed, the publish waits on the phone, and says so.
        let seeded = try await stack.seedQueuedDepopListing()
        let before = try await stack.depopProducts().count
        try await waitFor("the publish to wait on the phone") {
            try await stack.listing(id: seeded.listingId).statusDisplay.label.contains("open Listora on your iPhone")
        }

        // Opening the app runs it: the listing goes live on Depop, in the seller's session here.
        launch(stack, reset: false)
        try await waitFor("the listing to go live", timeout: 120) {
            try await stack.listing(id: seeded.listingId).status == "active"
        }
        let products = try await stack.depopProducts()
        XCTAssertEqual(products.count, before + 1)
        let product = try XCTUnwrap(products.last)
        XCTAssertEqual(product.status, "ONSALE")
        XCTAssertEqual(product.priceCents, 4500)
        snapshot("1-listed-from-this-iphone")

        // Ending it waits for the phone too; coming back to the app runs it.
        try await stack.endListing(id: seeded.listingId)
        XCUIDevice.shared.press(.home)
        app.activate()
        try await waitFor("the listing to end", timeout: 120) {
            try await stack.listing(id: seeded.listingId).status == "ended"
        }
        let ended = try await stack.depopProducts().first { $0.slug == product.slug }
        XCTAssertEqual(ended?.status, "DELETED")
    }

    /// The local stack, with Depop unlinked: no session, and no work waiting for a phone that
    /// an earlier test linked it on.
    func freshStack() async throws -> E2EStack {
        let stack = try E2EStack.fromEnvironment()
        self.stack = stack
        try await stack.clearDepopChecks()
        try await stack.unlink("depop")
        return stack
    }

    func launch(_ stack: E2EStack, reset: Bool) {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": reset ? "1" : "0",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
    }

    func openLinkAccounts() {
        let settings = app.buttons["settings.open"]
        XCTAssertTrue(settings.waitForExistence(timeout: 30), "no Settings\n\(app.debugDescription)")
        settings.tap()
        let linkAccounts = app.buttons["settings.linkAccounts"]
        XCTAssertTrue(linkAccounts.waitForExistence(timeout: 20), "no Link accounts\n\(app.debugDescription)")
        linkAccounts.tap()
        // The list waits on the API, which answered in 30 to 40 seconds right after launch on a
        // busy CI runner (run 40882331264), while the launch's sync and checks ran.
        XCTAssertTrue(
            element("linkAccounts.status.depop").waitForExistence(timeout: 60),
            "no Depop row\n\(app.debugDescription)",
        )
    }

    /// Signs in on the fake Depop in the app's sign-in page, runs `before` once signed in, and
    /// hands the session over; then waits until the phone's check says Linked.
    func link(
        waitForLinked: Bool = true,
        before: () async throws -> Void = {},
    ) async throws {
        app.buttons["linkAccounts.link.depop"].tap()
        let web = app.webViews.firstMatch
        let username = web.textFields.firstMatch
        XCTAssertTrue(username.waitForExistence(timeout: 20), "the sign-in page did not load\n\(app.debugDescription)")
        username.tap()
        username.typeText("e2e-seller")
        let password = web.secureTextFields.firstMatch
        password.tap()
        // Return submits the form: WebKit zooms into a focused field, which can leave the button
        // off screen.
        password.typeText("not-for-listora\n")
        XCTAssertTrue(
            web.staticTexts["Selling hub"].waitForExistence(timeout: 30),
            "the fake Depop did not sign in\n\(app.debugDescription)",
        )
        try await before()
        app.buttons["signIn.done"].tap()
        if waitForLinked {
            await self.waitForLinked()
        }
    }

    private func waitForLinked() async {
        let status = element("linkAccounts.status.depop")
        let linked = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "Linked"), object: status)
        await fulfillment(of: [linked], timeout: 90)
    }

    /// Polls `condition` every second until it holds.
    func waitFor(
        _ what: String,
        timeout: TimeInterval = 30,
        _ condition: () async throws -> Bool,
    ) async throws {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if try await condition() {
                return
            }
            try await Task.sleep(for: .seconds(1))
        }
        XCTFail("timed out waiting for \(what)")
    }
}

import XCTest

/// The full-stack end-to-end suite (plan task T-27, docs/features/e2e.md): the app against
/// everything the backend has, on fakes only. `make e2e-full` starts the full local stack
/// (packages/e2e, `--marketplaces all`): the API and the worker, the fake eBay (with its
/// notifications), the fake Depop API, the fake Poshmark and Mercari sites (which the app's phone
/// runtime acts on, as Poshmark and Mercari run on the seller's iPhone), the fake eBay site (the
/// second seller's eBay, automated in the cloud by the browser runner), and the fake AI. Every
/// status the suite waits for is the server's own label, which says "confirmed by" only after the
/// marketplace was read back.
///
/// Under `make ios-test` (the eBay-only stack) these tests skip.
@MainActor
final class FullStackUITests: XCTestCase {
    let app = XCUIApplication()

    /// Every marketplace, in the order the app lists them.
    static let marketplaces = ["ebay", "depop", "poshmark", "mercari"]
    static let names = ["ebay": "eBay", "depop": "Depop", "poshmark": "Poshmark", "mercari": "Mercari"]
    /// A seeded item every marketplace takes (Depop's API maps t-shirts).
    static let tee: [String: String] = [
        "title": "Levi's Graphic Tee",
        "description": "Blue Levi's graphic tee in soft cotton, size M. Light fading on the print.",
        "category": "clothing/tops/t_shirts",
    ]

    override func setUp() async throws {
        continueAfterFailure = false
    }

    /// Scenarios 1 and 2, from a signed-out phone: sign in with the emailed code, link Poshmark
    /// and Mercari on this iPhone, then photos to an AI draft, review, price, and save; listed on
    /// eBay and Depop through their APIs and on Poshmark and Mercari from this iPhone, each
    /// confirmed by read-back. Then it sells on eBay: eBay's notification records the sale,
    /// auto-delist takes it down everywhere else, and the item screen shows what each
    /// marketplace confirmed.
    func testSignInPhotosToListedEverywhereThenAnEbaySaleDelistsTheRest() async throws {
        let full = try await prepared()
        try await signIn(full)
        try await linkOnThisPhone(full, ["poshmark", "mercari"])

        let sku = try createItemFromPhotos()
        try openItem(sku: sku)
        try listEverywhere()
        try waitForActiveEverywhere()
        keepScreenshot("Listed everywhere")

        try await full.sellOnEbay(sku: sku)
        // The seller opens the item again (as from the sale's notification).
        let truth = [
            "ebay": "Sold (confirmed by eBay)",
            "depop": "Marked sold (confirmed by Depop)",
            "poshmark": "Ended (confirmed by Poshmark)",
            "mercari": "Ended (confirmed by Mercari)",
        ]
        try require(reopenUntil(sku: sku, timeout: 240) {
            truth.allSatisfy { self.statusLabel($0.key) == $0.value }
                && self.element("item.delistRun").label == "Ended on all your other shops"
        }, statuses())
        try require(element("item.sale").label.contains("On eBay"), element("item.sale").label)
        keepScreenshot("Sold on eBay, delisted everywhere")
    }

    /// Scenario 3: the delist after a sale fails on one marketplace (Poshmark refuses the change
    /// this iPhone sends): the item screen says so with Retry, the others are delisted, and Retry
    /// works.
    func testADelistThatFailsOnOneMarketplaceShowsRetryAndTheRetryDelistsIt() async throws {
        let full = try await prepared()
        try launch(token: full.stack.token, email: full.stack.email, full: full)
        try await linkOnThisPhone(full, ["poshmark", "mercari"])
        let item = try await full.seedListedItem(on: Self.marketplaces, details: Self.tee)
        try openItem(sku: item.sku)
        try waitForActiveEverywhere()

        try await full.injectSiteFault(
            marketplace: "poshmark",
            action: "update",
            type: "reject",
            message: "This listing can't be changed right now.",
        )
        try await full.sellOnEbay(sku: item.sku)
        try require(reopenUntil(sku: item.sku, timeout: 240) {
            self.statusLabel("poshmark") == "Couldn't end the listing. Tap Retry."
                && self.statusLabel("mercari") == "Ended (confirmed by Mercari)"
                && self.statusLabel("depop") == "Marked sold (confirmed by Depop)"
        }, statuses())
        let run = element("item.delistRun")
        try require(run.label == "Couldn't end the listing on Poshmark. Tap Retry on the item.", run.label)
        let detail = scrolledTo(element("marketplace.poshmark.detail"))
        try require(detail.label.contains("can't be changed right now"), detail.label)
        keepScreenshot("Delist failed on Poshmark")

        scrolledTo(app.buttons["marketplace.poshmark.action.retry"]).tap()
        try require(
            waitForLabel(of: scrolledTo(status("poshmark")), "Ended (confirmed by Poshmark)", timeout: 120),
            statusLabel("poshmark"),
        )
        try require(waitForLabel(of: run, "Ended on all your other shops", timeout: 30), run.label)
        keepScreenshot("Retry delisted it")
    }

    /// Scenario 4 on this iPhone: Mercari shows a CAPTCHA while the phone lists an item. Listora
    /// never solves one: the app hands the page to the seller; "Not now" stops the step without
    /// claiming anything, and it goes live once Mercari stops asking.
    func testACheckOnThisIPhoneIsHandedToTheSellerAndNeverPassedForThem() async throws {
        let full = try await prepared()
        try launch(token: full.stack.token, email: full.stack.email, full: full)
        try await linkOnThisPhone(full, ["mercari"])
        try await full.injectSiteFault(marketplace: "mercari", action: "form", type: "captcha")
        let item = try await full.seedListedItem(on: ["mercari"], details: Self.tee)

        let banner = element("handOff.banner")
        try require(banner.waitForExistence(timeout: 90), "no hand-off\n\(app.debugDescription)")
        try require(app.staticTexts["Mercari wants to check it's you"].exists, "the hand-off does not say why")
        keepScreenshot("Mercari's check handed to the seller")
        app.buttons["handOff.notNow"].tap()
        try require(waitForAbsence(of: banner, timeout: 10), "Not now did not close the hand-off")

        try openItem(sku: item.sku)
        try require(
            waitForLabel(of: scrolledTo(status("mercari")), "For sale (confirmed by Mercari)", timeout: 180),
            statusLabel("mercari"),
        )
        keepScreenshot("Listed once Mercari stopped asking")
    }

    /// Scenarios 4 and 6 in the cloud: eBay shows a CAPTCHA while the browser runner lists the
    /// second seller's item. The step becomes a task, the connection needs relinking (the health
    /// screen and Link accounts say so), and Relink signs in again.
    func testACaptchaInTheCloudBecomesATaskAndRelinkFixesTheConnection() async throws {
        let full = try await prepared()
        // A fresh session before and after, so a rerun starts with eBay automated.
        try await full.linkSecondSellersEbay()
        addTeardownBlock { try await full.linkSecondSellersEbay() }
        let item = try await full.seedReadyItem(seller: "second", details: Self.tee)
        try await full.injectSiteFault(marketplace: "ebay", action: "form", type: "captcha")
        try launch(token: full.secondToken, email: full.secondEmail, full: full)

        try openItem(sku: item.sku)
        scrolledTo(app.buttons["marketplace.ebay.action.list"]).tap()
        let next = app.buttons["listing.next"]
        try require(next.waitForExistence(timeout: 10), "the listing sheet did not open")
        try require(waitForEnabled(next), "eBay is not offered")
        next.tap()
        let publish = app.buttons["listing.publish"]
        try require(waitForLabel(of: publish, "Publish to eBay", timeout: 10), publish.label)
        publish.tap()

        // The runner met the CAPTCHA and stopped: the listing waits for the seller instead.
        try require(
            waitForLabel(of: scrolledTo(status("ebay")), "Your turn: list it on eBay", timeout: 120),
            statusLabel("ebay"),
        )
        keepScreenshot("CAPTCHA: action needed")

        app.areaButton("Tasks").tap()
        let task = app.buttons["tasks.row.list_manually.ebay.\(item.sku)"]
        try require(task.waitForExistence(timeout: 15), "the list task is not in the inbox")
        try require(app.buttons["tasks.row.reconnect.ebay.none"].exists, "no reconnect task")
        keepScreenshot("Tasks: list by hand, reconnect")

        // The health screen says eBay needs relinking, in the server's words.
        try openSettings()
        let marketplaces = app.buttons["settings.marketplaces"]
        try require(marketplaces.waitForExistence(timeout: 10), "no Marketplaces in Settings")
        marketplaces.tap()
        let health = element("marketplaces.ebay.status")
        try require(waitForLabel(of: health, "Sign in again", timeout: 15), health.label)
        let healthDetail = element("marketplaces.ebay.detail").label
        try require(healthDetail.contains("check you are a person"), healthDetail)
        keepScreenshot("Marketplaces: eBay needs relinking")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Relink: sign in on eBay again in Link accounts; the cloud's check passes.
        app.buttons["settings.linkAccounts"].tap()
        let linkStatus = element("linkAccounts.status.ebay")
        try require(waitForLabel(of: linkStatus, "Sign in again", timeout: 15), linkStatus.label)
        let relink = app.buttons["linkAccounts.link.ebay"]
        try require(relink.label == "Relink", relink.label)
        try await full.clearAllFaults()
        relink.tap()
        try signInOnFakeSite(username: "e2e_second_seller")
        try require(waitForLabel(of: linkStatus, "Linked", timeout: 120), linkStatus.label)
        keepScreenshot("Relinked")
    }

    /// Scenario 5: the seller marks the item sold on Mercari from the item screen; Listora takes
    /// it down everywhere else (Poshmark from this iPhone) and shows each confirmation.
    func testMarkSoldFromTheItemScreenDelistsEverywhereElse() async throws {
        let full = try await prepared()
        try launch(token: full.stack.token, email: full.stack.email, full: full)
        try await linkOnThisPhone(full, ["poshmark", "mercari"])
        let item = try await full.seedListedItem(on: Self.marketplaces, details: Self.tee)
        try openItem(sku: item.sku)
        try waitForActiveEverywhere()

        scrolledTo(app.buttons["item.markSold"]).tap()
        let mercari = app.buttons["markSold.marketplace.mercari"]
        try require(mercari.waitForExistence(timeout: 5), "Mercari is not offered to mark sold on")
        mercari.tap()
        let save = app.buttons["markSold.save"]
        try require(waitForEnabled(save), app.staticTexts["markSold.hint"].label)
        save.tap()

        let soldOn = app.staticTexts["sale.soldOn"]
        try require(soldOn.waitForExistence(timeout: 15), "the sale did not open")
        try require(soldOn.label.hasPrefix("Sold on Mercari"), soldOn.label)
        let delists = [
            "ebay": "Ended (confirmed by eBay)",
            "depop": "Marked sold (confirmed by Depop)",
            "poshmark": "Ended (confirmed by Poshmark)",
        ]
        for (marketplace, label) in delists {
            let delist = scrolledTo(element("sale.delist.\(marketplace)"))
            try require(waitForLabel(of: delist, label, timeout: 180), "\(marketplace): \(delist.label)")
        }
        try require(!element("sale.delist.mercari").exists, "the marketplace it sold on is not delisted")
        keepScreenshot("Marked sold on Mercari")
    }
}

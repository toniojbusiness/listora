import XCTest

/// The consignment screens against the local stack: Today's pickup cards, the clients' pages
/// (Everyone, a client with her items, pickups, money, and update, My own, To sort) and their
/// sheets, Pickups, a client sale's split, Money with a statement and the supplies log, Backup,
/// Client updates, Add Item's Listing for, and Settings > Business. On an iPad the clients are the
/// sidebar's rows; on an iPhone they are reached through Settings > Business > Clients.
///
/// Each part starts from a fresh launch and stands alone: one that fails is reported, with a
/// picture of where it stopped, and the tour goes on to the next. Every client and item is
/// invented, seeded through the stack's control endpoint (packages/e2e/src/control.ts).
extension ScreenshotTourUITests {
    func testConsignmentTour() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await ConsignmentTourSeed.make(on: stack)
        let tour = ConsignmentTour(test: self, stack: stack, seed: seed)
        let parts: [(String, @MainActor () throws -> Void)] = [
            ("clients", tour.clients),
            ("client-page", tour.clientPage),
            ("sorting", tour.sorting),
            ("pickups", tour.pickups),
            ("sale-split", tour.saleSplit),
            ("money", tour.money),
            ("backup", tour.backup),
            ("client-updates", tour.clientUpdates),
            ("listing-for", tour.listingFor),
            ("settings-business", tour.settingsBusiness),
        ]
        var failed: [String] = []
        for (name, part) in parts {
            do {
                try tour.launch()
                try part()
            } catch {
                failed.append("\(name): \(error)")
                try? shot("failed-\(name)", settle: 0.5)
            }
        }
        app.terminate()
        try require(failed.isEmpty, "parts of the consignment tour stopped early:\n" + failed.joined(separator: "\n"))
    }
}

/// The steps of the consignment tour. A part throws where it cannot go on.
@MainActor
struct ConsignmentTour {
    let test: ScreenshotTourUITests
    let stack: E2EStack
    let seed: ConsignmentTourSeed

    var app: XCUIApplication {
        test.app
    }

    /// The window has the sidebar (an iPad's wide window); otherwise the tab rail.
    private var isWide: Bool {
        app.sidebar.exists
    }

    func launch() throws {
        app.terminate()
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        try check(app.waitForShell(timeout: 20), "the app did not open signed in")
    }

    // MARK: Parts

    /// Today with the pickup cards, Everyone, and the new client sheet.
    func clients() throws {
        try check(app.staticTexts["today.count"].waitForExistence(timeout: 20), "Today did not load")
        try test.shot("70-today-consignment", settle: 3)
        try openClients("Everyone")
        try test.shot("71-everyone", settle: 3)
        let add = app.buttons["clients.add"]
        try check(add.waitForExistence(timeout: 10), "Everyone has no way to add a client")
        add.tap()
        let cancel = app.buttons["clients.editor.cancel"]
        try check(cancel.waitForExistence(timeout: 10), "the new client sheet did not open")
        try test.shot("72-client-new")
        cancel.tap()
        try openClients("My own")
        try test.shot("81-my-own", settle: 3)
    }

    /// A client's page from top to bottom, both layouts of her items, and the page's sheets.
    func clientPage() throws {
        try openClients("Client \(seed.jane.number)")
        try check(app.staticTexts["clientPage.heading"].waitForExistence(timeout: 15), "the client's page did not open")
        try test.shot("73-client-page", settle: 3)

        let layout = app.buttons["clientInventory.layout"]
        if layout.waitForExistence(timeout: 5), layout.isHittable {
            layout.tap()
            try test.shot("74-client-page-list")
            layout.tap()
        }
        let card = app.descendants(matching: .any)["clientInventory.item.\(seed.janeItems[0].sku)"]
        if scroll(to: card, swipes: 4) {
            card.tap()
            let done = app.buttons["clients.item.done"]
            try check(done.waitForExistence(timeout: 10), "a card did not open the item sheet")
            try test.shot("75-item-sheet")
            done.tap()
        }
        for (section, name) in [
            ("pickups.section", "76-client-page-pickups"),
            ("clientMoney.section", "77-client-page-money"),
            ("clientUpdate.section", "78-client-page-update"),
        ] where scroll(to: app.descendants(matching: .any)[section], swipes: 14) {
            try test.shot(name)
        }
        for _ in 0 ..< 16 where !app.buttons["clientPage.edit"].isHittable {
            app.swipeDown()
        }

        let post = app.buttons["clientPosting.open"]
        if post.exists, post.isHittable {
            post.tap()
            let close = app.buttons["clientPosting.close"]
            try check(close.waitForExistence(timeout: 10), "Post all did not open")
            try test.shot("79-post-all")
            close.tap()
        }
        app.buttons["clientPage.edit"].tap()
        let cancel = app.buttons["clients.editor.cancel"]
        try check(cancel.waitForExistence(timeout: 10), "the client's editor did not open")
        try test.shot("80-client-edit")
        cancel.tap()
        let codes = app.buttons["clientPage.codes"]
        if codes.waitForExistence(timeout: 5), codes.isHittable {
            codes.tap()
            let done = app.buttons["clients.codes.done"]
            try check(done.waitForExistence(timeout: 10), "Check codes did not open")
            try test.shot("82-check-codes")
            done.tap()
        }
    }

    /// To sort, with an item ticked and the move sheet.
    func sorting() throws {
        try openClients("To sort")
        let row = app.buttons["clients.item.\(seed.unsorted.id)"]
        try check(row.waitForExistence(timeout: 15), "the unsorted item is not under To sort")
        try test.shot("83-to-sort")
        row.tap()
        app.buttons["clients.sort.move"].tap()
        let confirm = app.buttons["clients.move.confirm"]
        try check(confirm.waitForExistence(timeout: 10), "the move sheet did not open")
        try test.shot("84-move-items")
        app.buttons["Cancel"].firstMatch.tap()
    }

    // MARK: Ways in

    /// One of the clients rows ("Everyone", "Client 3", "My own", "To sort"): the sidebar's in a
    /// wide window, and in a narrow one the row of Settings > Business > Clients.
    func openClients(_ row: String) throws {
        if isWide {
            let button = app.sidebar.buttons[row]
            try check(button.waitForExistence(timeout: 15), "no \(row) in the sidebar")
            button.tap()
            return
        }
        let listed = app.buttons["clients.list.\(row)"]
        if !listed.exists {
            if app.navigationBars.buttons.element(boundBy: 0).exists,
               !app.buttons["settings.open"].firstMatch.isHittable
            {
                // A clients page is open: back to the list.
                app.navigationBars.buttons.element(boundBy: 0).tap()
            } else {
                try openSettings()
                let clients = app.buttons["settings.business.clients"]
                try check(scroll(to: clients), "no Clients row in Settings")
                clients.tap()
            }
        }
        try check(listed.waitForExistence(timeout: 15), "no \(row) in the clients list")
        listed.tap()
        try check(app.navigationBars[row].waitForExistence(timeout: 10), "the \(row) page did not open")
    }

    /// Settings: the sidebar's own row in a wide window, the avatar in Today's header otherwise.
    func openSettings() throws {
        if isWide {
            app.buttons["sidebar.settings"].tap()
        } else {
            app.areaButton("Today").tap()
            let avatar = app.buttons["settings.open"].firstMatch
            try check(avatar.waitForExistence(timeout: 10), "no way into Settings")
            avatar.tap()
        }
        try check(app.navigationBars["Settings"].waitForExistence(timeout: 10), "Settings did not open")
    }

    /// A screen of Settings > Business, by its row's name and its title.
    func openBusiness(_ row: String, title: String) throws {
        try openSettings()
        let button = app.buttons["settings.business.\(row)"]
        try check(scroll(to: button), "Settings > Business has no \(row) row")
        button.tap()
        try check(app.navigationBars[title].waitForExistence(timeout: 15), "\(title) did not open")
    }

    /// Swipes up until `element` can be tapped: the lists build their rows as they scroll in.
    func scroll(to element: XCUIElement, swipes: Int = 12) -> Bool {
        for _ in 0 ..< swipes {
            if element.waitForExistence(timeout: 2), element.isHittable {
                return true
            }
            app.swipeUp()
        }
        return element.exists && element.isHittable
    }

    func check(_ condition: Bool, _ message: String) throws {
        guard condition else { throw RequirementFailed(description: message) }
    }
}

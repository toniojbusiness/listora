import XCTest

/// The consignment tour's parts behind Settings and the tabs: Pickups, a client's sale, Money,
/// Backup, Client updates, Add Item's Listing for, and Settings > Business.
extension ConsignmentTour {
    /// Settings > Business > Pickups, a pickup, and the new pickup sheet.
    func pickups() throws {
        try openBusiness("pickups", title: "Pickups")
        let pickup = app.descendants(matching: .any)["pickups.pickup.\(seed.giveBack.client.pickupId)"]
        try check(
            scroll(to: app.descendants(matching: .any)["pickups.item.\(seed.giveBack.unlisted.sku)"]),
            "no Give back list",
        )
        try test.shot("85-pickups")
        let new = app.buttons["pickups.new"]
        if new.exists, new.isHittable {
            new.tap()
            let save = app.buttons["pickups.new.save"]
            try check(save.waitForExistence(timeout: 10), "the new pickup sheet did not open")
            try test.shot("86-pickup-new")
            app.buttons["Cancel"].firstMatch.tap()
        }
        try check(scroll(to: pickup), "the seeded pickup has no card")
        pickup.tap()
        try check(
            scroll(to: app.buttons["pickups.returned.\(seed.giveBack.unlisted.sku)"]),
            "the pickup did not open with its items",
        )
        try test.shot("87-pickup")
    }

    /// A client's sale: the split, estimated, and the sheet that takes the site's payout.
    func saleSplit() throws {
        app.areaButton("Sales").tap()
        let row = app.buttons["sales.row.\(seed.sale.item.sku)"]
        try check(scroll(to: row, swipes: 6), "the client's sale is not in Sales")
        try test.shot("88-sales-with-clients")
        row.tap()
        let estimated = app.descendants(matching: .any)["saleSplit.estimated"]
        try check(estimated.waitForExistence(timeout: 20), "the sale shows no split")
        try test.shot("89-sale")
        let typePayout = app.buttons["saleSplit.typePayout"]
        try check(scroll(to: typePayout, swipes: 6), "the split takes no payout")
        try test.shot("90-sale-split")
        typePayout.tap()
        try check(app.buttons["sitePayout.save"].waitForExistence(timeout: 10), "the payout sheet did not open")
        try test.shot("91-site-payout")
        app.buttons["Cancel"].firstMatch.tap()
    }

    /// Settings > Business > Money: take-home and payday, a statement, and the supplies log.
    func money() throws {
        try openBusiness("money", title: "Money")
        try check(
            app.descendants(matching: .any)["money.takeHome"].waitForExistence(timeout: 20),
            "Money did not load",
        )
        try test.shot("92-money", settle: 2)
        let client = app.buttons["money.payday.client-\(seed.sale.client.number)"]
        try check(scroll(to: client), "the client with a sale is not on payday")
        client.tap()
        try check(
            app.descendants(matching: .any)["statement.total"].waitForExistence(timeout: 20),
            "the statement did not open",
        )
        try test.shot("93-statement", settle: 2)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let supplies = app.buttons["money.supplies"]
        try check(scroll(to: supplies), "Money has no way to the supplies log")
        supplies.tap()
        let add = app.buttons["supplies.add"]
        try check(add.waitForExistence(timeout: 15), "the supplies log did not open")
        try test.shot("94-supplies")
        add.tap()
        try check(app.buttons["supply.save"].waitForExistence(timeout: 10), "the new purchase sheet did not open")
        try test.shot("95-supply-new")
        app.buttons["Cancel"].firstMatch.tap()
    }

    /// Settings > Business > Backup, and the password sheet of the full backup.
    func backup() throws {
        try openBusiness("backup", title: "Backup")
        let full = app.buttons["backup.full.make"]
        try check(full.waitForExistence(timeout: 15), "Backup did not load")
        try test.shot("96-backup")
        try check(scroll(to: full), "the full backup cannot be started")
        full.tap()
        let cancel = app.buttons["backup.password.cancel"]
        try check(cancel.waitForExistence(timeout: 10), "the password sheet did not open")
        try test.shot("97-backup-password")
        cancel.tap()
    }

    /// Settings > Business > Client updates, and the update written for the client who is due.
    func clientUpdates() throws {
        try openBusiness("clientUpdates", title: "Client updates")
        let row = app.buttons["clientUpdates.row.\(seed.update.client.number)"]
        try check(scroll(to: row), "the client who is due is not listed")
        try test.shot("98-client-updates")
        row.tap()
        try check(
            app.descendants(matching: .any)["clientUpdate.words"].waitForExistence(timeout: 20),
            "the update did not open",
        )
        try test.shot("99-client-update", settle: 2)
    }

    /// Add Item with the Listing for bar, and the choice sheet.
    func listingFor() throws {
        app.areaButton("Add").tap()
        let bar = app.buttons["addItem.listingFor"]
        try check(bar.waitForExistence(timeout: 15), "Add Item has no Listing for bar")
        try test.shot("100-add-listing-for")
        bar.tap()
        let client = app.buttons["listingFor.client.\(seed.jane.number)"]
        try check(scroll(to: client, swipes: 4), "the choice sheet did not open")
        try test.shot("101-listing-for-choice")
        client.tap()
        try test.shot("102-listing-for-pickups")
        app.buttons["listingFor.cancel"].tap()
    }

    /// Settings with its Business rows; in a narrow window also the clients list they lead to.
    func settingsBusiness() throws {
        try openSettings()
        let clients = app.buttons["settings.business.clients"]
        try check(scroll(to: clients), "Settings has no Business rows")
        try test.shot("103-settings-business")
        clients.tap()
        try check(app.buttons["clients.list.Everyone"].waitForExistence(timeout: 15), "the clients list did not open")
        try test.shot("104-clients-list")
    }
}

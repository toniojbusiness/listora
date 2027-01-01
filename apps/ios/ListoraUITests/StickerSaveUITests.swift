import XCTest

/// "Save sticker" on an item's card and row, against the local stack (`make ios-ui-test`,
/// packages/e2e): one tap saves the item's sticker as a file without opening the item, the first
/// tap asks where once, and the note says where it went. The folder is the one the scripted
/// printing hands over (`LISTORA_SCRIPTED_PRINTING`), since a test cannot drive the system's
/// folder picker. The item on the server is the same before and after.
@MainActor
final class StickerSaveUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testSaveStickerOnACardSavesItsFileWithoutOpeningTheItemAndChangesNothing() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedStickerItems()
        let before = try await stack.stickerItem(sku: seed.coded.sku)
        let code = try XCTUnwrap(before.clientCode, "the client's item has no code")
        let letters = String(code.prefix { $0.isLetter })
        let number = try XCTUnwrap(Int(code.dropFirst(letters.count)), "not a code: \(code)")
        launch(signedInTo: stack)

        // The grid: each card has its own Save sticker button, on the photo.
        let card = app.buttons["inventory.row.\(seed.coded.sku)"]
        let save = app.buttons["inventory.saveSticker.\(seed.coded.sku)"]
        try require(card.waitForExistence(timeout: 20), "the seeded item is not in the inventory")
        try require(save.waitForExistence(timeout: 5), "the card has no Save sticker button")
        XCTAssertEqual(save.label, "Save sticker, \(seed.codedTitle)")
        try require(save.isHittable, "Save sticker cannot be tapped")
        keepScreenshot("Save sticker - grid")

        // The first tap asks where, once.
        save.tap()
        let question = app.alerts["Where should Listora save stickers?"]
        try require(question.waitForExistence(timeout: 10), "the first save did not ask for a folder")
        keepScreenshot("Save sticker - where")
        question.buttons["Choose a folder"].tap()

        // Saved under the code's number, in the client's folder; the item did not open.
        let note = app.staticTexts["toast.message"]
        try require(note.waitForExistence(timeout: 20), "nothing said the sticker was saved")
        XCTAssertEqual(note.label, "Saved to Listora Stickers/\(letters)/\(number).pdf")
        XCTAssertTrue(app.buttons["sticker.saved.show"].exists, "no Show beside the note")
        keepScreenshot("Save sticker - saved")
        XCTAssertTrue(app.navigationBars["Inventory"].exists, "the tap opened the item")
        try require(note.waitForNonExistence(timeout: 15), "the note stayed")

        // The list: the same button on each row, and no question the second time. The seller's
        // own item goes to My stock under its own Listora code.
        app.buttons["inventory.layout"].tap()
        let ownSave = app.buttons["inventory.saveSticker.\(seed.own.sku)"]
        try require(ownSave.waitForExistence(timeout: 10), "the row has no Save sticker button")
        try require(save.exists, "the client's row has no Save sticker button")
        keepScreenshot("Save sticker - list")
        ownSave.tap()
        try require(note.waitForExistence(timeout: 20), "nothing said the second sticker was saved")
        XCTAssertEqual(note.label, "Saved to Listora Stickers/My stock/\(seed.own.sku).pdf")
        XCTAssertFalse(question.exists, "the folder was asked for twice")

        // While choosing items the rows have no Save sticker: the selection bar has its own.
        app.buttons["inventory.select"].tap()
        try require(save.waitForNonExistence(timeout: 5), "Save sticker shows while choosing items")
        app.buttons["inventory.selectDone"].tap()
        try require(save.waitForExistence(timeout: 5))
        app.buttons["inventory.layout"].tap()

        try saveFromTheClientsPage(seed, path: "Listora Stickers/\(letters)/\(number).pdf")

        // Settings > Stickers shows where they go.
        try openStickerSettings()
        let folder = app.descendants(matching: .any)["stickers.folder"].firstMatch
        try require(folder.waitForExistence(timeout: 10), "Settings does not show the folder")
        XCTAssertEqual(folder.label, "Listora Stickers, in Scripted sticker folder")
        XCTAssertTrue(app.buttons["stickers.changeFolder"].exists)
        keepScreenshot("Save sticker - settings")

        // Nothing of the item changed on the server.
        let after = try await stack.stickerItem(sku: seed.coded.sku)
        XCTAssertEqual(after, before)
    }

    /// The selection bar's "Save stickers": the chosen items' stickers in one action, a file
    /// each or one PDF, with one summary at the end.
    func testSaveStickersForChosenItemsSavesAFileEachOrOnePDF() async throws {
        let stack = try E2EStack.fromEnvironment()
        let seed = try await stack.seedStickerItems()
        let before = try await stack.stickerItem(sku: seed.coded.sku)
        let code = try XCTUnwrap(before.clientCode, "the client's item has no code")
        let letters = String(code.prefix { $0.isLetter })
        launch(signedInTo: stack)

        try chooseBoth(seed)
        try saveAFileEach(letters: letters)
        try saveOnePDF(letters: letters)
        app.buttons["inventory.selectDone"].tap()

        // Nothing of the item changed on the server.
        let after = try await stack.stickerItem(sku: seed.coded.sku)
        XCTAssertEqual(after, before)
    }

    private var bulkStickers: XCUIElement {
        app.buttons["inventory.bulk.stickers"]
    }

    private var bulkSummary: XCUIElement {
        app.descendants(matching: .any)["stickers.bulk.summary"].firstMatch
    }

    /// Chooses the two seeded items; the bar then offers Stickers beside its other changes.
    private func chooseBoth(_ seed: StickerSeed) throws {
        let select = app.buttons["inventory.select"]
        try require(select.waitForExistence(timeout: 20), "the inventory has no Select")
        select.tap()
        for sku in [seed.coded.sku, seed.own.sku] {
            let row = app.buttons["inventory.row.\(sku)"]
            try require(row.waitForExistence(timeout: 10), "no card for \(sku)")
            row.tap()
        }
        try require(bulkStickers.waitForExistence(timeout: 5), "the selection bar has no Save stickers")
        XCTAssertEqual(bulkStickers.label, "Save stickers")
        keepScreenshot("Save stickers - selection bar")
    }

    /// A file for each sticker is the choice already made; the first save asks where, once; and
    /// one summary says how many went where.
    private func saveAFileEach(letters: String) throws {
        bulkStickers.tap()
        let start = app.buttons["stickers.bulk.start"]
        try require(start.waitForExistence(timeout: 10), "the sheet did not open")
        XCTAssertEqual(start.label, "Save 2 stickers")
        XCTAssertTrue(app.buttons["stickers.bulk.kind.files"].isSelected, "a file each is not the default")
        keepScreenshot("Save stickers - choice")
        start.tap()
        let question = app.alerts["Where should Listora save stickers?"]
        try require(question.waitForExistence(timeout: 10), "the first save did not ask for a folder")
        question.buttons["Choose a folder"].tap()

        try require(bulkSummary.waitForExistence(timeout: 30), "no summary")
        try require(
            bulkSummary.label.contains("Saved 2 stickers: 1 in \(letters), 1 in My stock."),
            "the summary says: \(bulkSummary.label)",
        )
        XCTAssertFalse(app.descendants(matching: .any)["stickers.bulk.failures"].exists, "a sticker was not saved")
        keepScreenshot("Save stickers - summary")
        app.buttons["stickers.bulk.done"].tap()
    }

    /// Again, as one PDF: the items are still chosen, and the folder is not asked for again.
    private func saveOnePDF(letters: String) throws {
        try require(bulkStickers.waitForExistence(timeout: 10), "the selection ended with the sheet")
        bulkStickers.tap()
        let onePDF = app.buttons["stickers.bulk.kind.onePDF"]
        try require(onePDF.waitForExistence(timeout: 10), "no choice of one PDF")
        onePDF.tap()
        XCTAssertTrue(onePDF.isSelected)
        app.buttons["stickers.bulk.start"].tap()
        try require(bulkSummary.waitForExistence(timeout: 30), "no summary of the one PDF")
        let name = "Listora Stickers/2 stickers - \(letters), My stock - "
        try require(
            bulkSummary.label.contains("Saved 2 stickers in one PDF: \(name)"),
            "the summary says: \(bulkSummary.label)",
        )
        XCTAssertFalse(app.alerts.firstMatch.exists, "the folder was asked for twice")
        keepScreenshot("Save stickers - one PDF")

        // And from its summary to the printer (the scripted one: the system's sheet ends a test).
        let print = app.buttons["stickers.bulk.print"]
        try require(print.exists, "the one PDF's summary has no Print")
        print.tap()
        let printed = app.descendants(matching: .any)["stickers.bulk.printed"].firstMatch
        try require(printed.waitForExistence(timeout: 10), "nothing said it was printed")
        keepScreenshot("Save stickers - printed")
        app.buttons["stickers.bulk.done"].tap()
    }

    /// A client's page (a wide window's sidebar): the same button on each photo card and on each
    /// row of the plain list, saving to the same file.
    private func saveFromTheClientsPage(_ seed: StickerSeed, path: String) throws {
        guard isPad else { return }
        app.otherElements["sidebar"].buttons["Client \(seed.clientNumber)"].tap()
        try require(
            app.staticTexts["clientPage.heading"].waitForExistence(timeout: 10),
            "the client's page did not open",
        )
        try saveEverythingForSale(from: app.otherElements["clientInventory"])
        // The page's own button: the Inventory tab keeps its screen under the page, out of reach.
        let save = app.otherElements["clientInventory"].buttons["inventory.saveSticker.\(seed.coded.sku)"]
        try require(scroll(to: save), "the client's card has no Save sticker button")
        keepScreenshot("Save sticker - client wall")
        save.tap()
        let note = app.staticTexts["toast.message"]
        try require(note.waitForExistence(timeout: 20), "nothing said the sticker was saved from the client's page")
        XCTAssertEqual(note.label, "Saved to \(path)")
        XCTAssertFalse(app.buttons["item.printSticker"].exists, "the tap opened the item")
        try require(note.waitForNonExistence(timeout: 15), "the note stayed")

        app.buttons["clientInventory.layout"].tap()
        try require(app.otherElements["clientPage.list"].waitForExistence(timeout: 10), "no plain list")
        try require(scroll(to: save), "the client's row has no Save sticker button")
        keepScreenshot("Save sticker - client list")
        app.buttons["clientInventory.layout"].tap()
        app.areaButton("Inventory").tap()
    }

    /// The page's "Save stickers for what's for sale": opens the choice for all of theirs at once.
    private func saveEverythingForSale(from page: XCUIElement) throws {
        let all = page.buttons["clientInventory.saveStickers"]
        try require(scroll(to: all), "the client's page has no Save stickers")
        keepScreenshot("Save stickers - client page")
        all.tap()
        let start = app.buttons["stickers.bulk.start"]
        try require(start.waitForExistence(timeout: 20), "Save stickers did not open")
        XCTAssertTrue(start.label.hasPrefix("Save "), start.label)
        start.tap()
        try require(bulkSummary.waitForExistence(timeout: 60), "no summary of the client's stickers")
        XCTAssertFalse(app.descendants(matching: .any)["stickers.bulk.failures"].exists, "a sticker was not saved")
        keepScreenshot("Save stickers - client summary")
        app.buttons["stickers.bulk.done"].tap()
        try require(bulkSummary.waitForNonExistence(timeout: 10), "the summary stayed")
    }

    /// Scrolls the page up until the element is built and can be tapped.
    private func scroll(to element: XCUIElement) -> Bool {
        let page = app.scrollViews.firstMatch
        for _ in 0 ..< 12 where !(element.exists && element.isHittable) {
            page.swipeUp(velocity: .slow)
        }
        return element.exists && element.isHittable
    }

    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    private func launch(signedInTo stack: E2EStack) {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
            "LISTORA_SCRIPTED_PRINTING": "1",
        ]
        app.launchQuietly()
        let inventory = app.areaButton("Inventory")
        XCTAssertTrue(inventory.waitForExistence(timeout: 15))
        inventory.tap()
    }

    /// Settings > Stickers, from the sidebar in a wide window and from Today's avatar in a
    /// narrow one.
    private func openStickerSettings() throws {
        if isPad {
            app.buttons["sidebar.settings"].tap()
        } else {
            app.areaButton("Today").tap()
            let avatar = app.buttons["settings.open"].firstMatch
            try require(avatar.waitForExistence(timeout: 10), "no way into Settings")
            avatar.tap()
        }
        try require(app.navigationBars["Settings"].waitForExistence(timeout: 10), "Settings did not open")
        let row = app.buttons["settings.stickers"]
        let list = app.collectionViews.firstMatch
        let bottom = app.windows.firstMatch.frame.maxY - 100
        for _ in 0 ..< 10 where !(row.exists && row.isHittable && row.frame.maxY < bottom) {
            list.swipeUp(velocity: .slow)
        }
        try require(row.exists, "Settings has no Stickers row")
        row.tap()
        try require(app.navigationBars["Stickers"].waitForExistence(timeout: 10), "Stickers did not open")
    }

    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// A client's item, which has a code, and one of the seller's own, which has none.
private struct StickerSeed {
    let coded: SeededItem
    let codedTitle: String
    /// The client's number, as the sidebar names them ("Client 1").
    let clientNumber: Int
    let own: SeededItem
}

/// What of an item must be the same after its sticker is saved: all the seller set on it.
private struct StickerItem: Decodable, Equatable {
    struct Details: Decodable, Equatable {
        let title: String?
        let storageLocationId: String?
    }

    let id: String
    let sku: String
    let status: String
    let version: Int
    let clientCode: String?
    let ownership: String?
    let details: Details
    let updatedAt: String
}

/// What the control endpoint's `POST /clients` answers for each client.
private struct StickerClient: Decodable {
    let id: String
    let number: Int
    let pickupId: String
}

extension E2EStack {
    /// One item of the stack's first invented client and one of the seller's own, newest in the
    /// inventory.
    fileprivate func seedStickerItems() async throws -> StickerSeed {
        let clients = try await JSONDecoder().decode([StickerClient].self, from: stickerControl("clients", [:]))
        let client = try XCTUnwrap(clients.first, "the stack seeded no clients")
        let title = "Wool Blend Coat"
        let coded = try await JSONDecoder().decode(SeededItem.self, from: stickerControl("items", [
            "details": ["title": title],
            "owner": ["ownership": "client", "clientId": client.id, "pickupId": client.pickupId],
        ]))
        let own = try await JSONDecoder().decode(SeededItem.self, from: stickerControl("items", [
            "details": ["title": "Vintage Band Tee"],
            "owner": ["ownership": "own"],
        ]))
        return StickerSeed(coded: coded, codedTitle: title, clientNumber: client.number, own: own)
    }

    /// The item as the API has it (`getItemBySku`).
    fileprivate func stickerItem(sku: String) async throws -> StickerItem {
        var request = URLRequest(url: apiURL.appending(path: "v1/skus/\(sku)"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(StickerItem.self, from: data)
    }

    private func stickerControl(_ path: String, _ body: [String: Any]) async throws -> Data {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: path))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        request.timeoutInterval = 120
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200 ..< 300).contains(status), "seeding \(path): \(String(bytes: data, encoding: .utf8) ?? "")")
        return data
    }
}

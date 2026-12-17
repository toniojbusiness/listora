import XCTest

/// The photos of a saved item in Edit, against the real API of the local stack: the stack seeds
/// a ready item with two processed photos. The second is made the cover, which the server then
/// has first; one is removed after the typed word, which the server then no longer has; and the
/// only photo left offers no way to remove it.
@MainActor
final class ItemPhotosUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testAnotherPhotoBecomesTheCoverAndAPhotoIsRemovedWithTheTypedWord() async throws {
        let stack = try E2EStack.fromEnvironment()
        let item = try await stack.seedReadyItem()
        let seeded = try await stack.photoIDs(ofItem: item.id)
        try require(seeded.count == 2, "the stack seeded \(seeded.count) photos, not two")
        launch(signedInTo: stack)
        let row = app.buttons["inventory.row.\(item.sku)"]
        try require(row.waitForExistence(timeout: 15), "the seeded item is not in the inventory")
        row.tap()
        let edit = app.buttons["item.edit"]
        try require(edit.waitForExistence(timeout: 15), "the item screen offers no Edit")
        edit.tap()
        let second = app.buttons["itemEdit.photo.1"]
        try require(second.waitForExistence(timeout: 15), "Edit shows no second photo")
        let close = app.buttons["itemEdit.cancel"]
        try require(close.label == "Cancel", close.label)
        keepScreenshot("Edit item - photos")

        // The second photo is made the cover: the server has it first, and nothing else changed.
        let makeCover = app.buttons["Make cover"]
        try require(second.tap(until: makeCover, timeout: 5), "the photo's choices did not open")
        keepScreenshot("Edit item - a photo's choices")
        makeCover.tap()
        try require(close.wait(until: NSPredicate(format: "label == %@", "Done")), "the change was not made")
        let reordered = try await stack.photoIDs(ofItem: item.id)
        try require(reordered == Array(seeded.reversed()), "the server's order is \(reordered)")

        // Removing asks first, with the typed word; the server then has one photo, the cover.
        let remove = app.buttons["Remove photo"]
        try require(second.tap(until: remove, timeout: 5), "the photo's choices did not open again")
        remove.tap()
        try require(app.confirmRemoval("Remove photo"), "the removal could not be confirmed")
        try require(second.waitForNonExistence(timeout: 15), "the removed photo is still shown")
        keepScreenshot("Edit item - one photo left")
        let left = try await stack.photoIDs(ofItem: item.id)
        try require(left == [seeded[1]], "the server has \(left)")

        // The only photo stays: it has no choices. Done closes Edit, and the item shows one photo.
        try require(app.descendants(matching: .any)["itemEdit.photo.0"].firstMatch.exists, "the last photo is gone")
        try require(!remove.exists, "the only photo can still be removed")
        close.tap()
        try require(close.waitForNonExistence(timeout: 10), "Done did not close Edit")
        let only = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Photo 1 of 1"))
        try require(only.firstMatch.waitForExistence(timeout: 15), "the item's screen does not show one photo")
    }

    private func launch(signedInTo stack: E2EStack) {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        let inventory = app.areaButton("Inventory")
        XCTAssertTrue(inventory.waitForExistence(timeout: 10))
        inventory.tap()
    }

    /// Keeps a screenshot in the result bundle, passing or not, for reviewing the screens.
    private func keepScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// The item's photos as `getItem` answers them, the cover first.
private struct ItemPhotosBody: Decodable {
    struct Photo: Decodable {
        let id: String
    }

    let photos: [Photo]
}

extension E2EStack {
    /// The ids of the item's photos in the server's order, the cover first (`getItem`).
    fileprivate func photoIDs(ofItem id: String) async throws -> [String] {
        var request = URLRequest(url: apiURL.appending(path: "v1/items/\(id)"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(ItemPhotosBody.self, from: data).photos.map(\.id)
    }
}

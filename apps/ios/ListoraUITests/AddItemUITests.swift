import XCTest

/// Drives the Add Item flow on the simulator: import fixture photos into a draft, set roles and
/// the cover, and find the draft unchanged after the app is relaunched. The simulator has no
/// camera, so photos come from `Fixtures/` through the app's debug fixture import (the same path as
/// the photo picker after selection). These tests have no server, so the draft stays on the phone
/// waiting to upload; `ReviewFlowUITests` takes a draft through the local stack's API.
@MainActor
final class AddItemUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
    }

    private var fixturesPath: String {
        get throws {
            let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Fixtures", withExtension: nil))
            return url.path(percentEncoded: false)
        }
    }

    private func launch(reset: Bool) throws {
        app.launchEnvironment = try ["LISTORA_FIXTURE_PHOTOS": fixturesPath]
        app.signInWithoutServer()
        if reset {
            app.launchEnvironment["LISTORA_RESET_LOCAL_DATA"] = "1"
        }
        app.launchQuietly()
        // The tab rail's button on an iPhone, the sidebar's row in an iPad's wide window. The
        // test may ask what it drives; the app never does.
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let tab = (isPad ? app.otherElements["sidebar"] : app.tabRail).buttons["Add"]
        XCTAssertTrue(tab.waitForExistence(timeout: 15))
        tab.tap()
    }

    private func tile(_ index: Int) -> XCUIElement {
        app.buttons["photo.tile.\(index)"]
    }

    /// Imports the three fixture photos into a new draft and waits for their tiles. On a slow
    /// simulator a tap can land before the button takes it and start nothing, so a tap that left
    /// the button enabled (no import running, no draft open) is repeated, up to three times.
    private func importFixturePhotos() {
        let button = app.buttons["addItem.importPhotos"]
        for _ in 0 ..< 3 where !tile(2).exists {
            if button.exists, button.isEnabled {
                button.tap()
            }
            _ = tile(2).waitForExistence(timeout: 30)
        }
        XCTAssertTrue(tile(2).exists, "the fixture photos did not import\n\(app.debugDescription)")
    }

    func testImportsFixturePhotosIntoADraftThatSurvivesRelaunch() throws {
        try launch(reset: true)
        XCTAssertTrue(app.staticTexts["Take photos once"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["draft.row"].exists, "the reset launch should start without drafts")

        // The new draft opens with the photos in order; roles follow the selection order.
        importFixturePhotos()
        XCTAssertTrue(tile(0).label.hasPrefix("Photo 1, Front, Cover"), tile(0).label)
        XCTAssertTrue(tile(1).label.hasPrefix("Photo 2, Back"), tile(1).label)
        XCTAssertTrue(tile(2).label.hasPrefix("Photo 3, Detail"), tile(2).label)
        XCTAssertFalse(tile(0).label.contains("Looks blurry"), tile(0).label)
        // No server answers in this test, as with no connection: the draft is saved here, says
        // it uploads on its own once the connection is back, and asks for no Retry
        // (docs/features/offline.md).
        let summary = app.descendants(matching: .any)["draft.uploadSummary"]
        let waiting = "Saved here. It uploads on its own once you're back online."
        XCTAssertTrue(waitForLabel(of: summary, prefix: waiting, timeout: 30), summary.label)
        XCTAssertFalse(app.buttons["draft.retry"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["draft.reviewNeedsInternet"].exists)

        // The third photo is the tag.
        tile(2).tap()
        let tag = app.buttons["photo.role.tag"]
        XCTAssertTrue(tag.waitForExistence(timeout: 5))
        tag.tap()
        XCTAssertTrue(tag.isSelected)
        // A tag photo shows what on-device tag reading found.
        XCTAssertTrue(app.descendants(matching: .any)["tagReading.card"].waitForExistence(timeout: 5))
        app.buttons["photo.done"].tap()
        XCTAssertTrue(waitForLabel(of: tile(2), prefix: "Photo 3, Tag"), tile(2).label)

        // The back becomes the cover.
        tile(1).tap()
        XCTAssertTrue(app.buttons["photo.makeCover"].waitForExistence(timeout: 5))
        app.buttons["photo.makeCover"].tap()
        app.buttons["photo.done"].tap()
        XCTAssertTrue(waitForLabel(of: tile(0), prefix: "Photo 1, Back, Cover"), tile(0).label)
        XCTAssertTrue(tile(1).label.hasPrefix("Photo 2, Front"), tile(1).label)

        // Back to the list: one draft with three photos.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let row = app.buttons["draft.row"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.label.contains("3 photos"), row.label)
        XCTAssertTrue(row.label.contains("Waiting for internet"), row.label)

        // A relaunch keeps the draft, its order, and its roles.
        app.terminate()
        try launch(reset: false)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        XCTAssertTrue(tile(2).waitForExistence(timeout: 10))
        XCTAssertTrue(tile(0).label.hasPrefix("Photo 1, Back, Cover"), tile(0).label)
        XCTAssertTrue(tile(1).label.hasPrefix("Photo 2, Front"), tile(1).label)
        XCTAssertTrue(tile(2).label.hasPrefix("Photo 3, Tag"), tile(2).label)
        // With no server the draft never uploads; the tag is read on the way to its upload. It
        // still waits, stopped for nothing, however long the server has been out of reach.
        XCTAssertFalse(tile(2).label.contains("Uploaded"), tile(2).label)
        XCTAssertTrue(waitForLabel(of: summary, prefix: waiting, timeout: 30), summary.label)
        XCTAssertFalse(app.buttons["draft.retry"].exists)
    }

    func testRemovesAPhotoAndDeletesADraft() throws {
        try launch(reset: true)
        importFixturePhotos()

        tile(0).tap()
        XCTAssertTrue(app.buttons["photo.delete"].waitForExistence(timeout: 5))
        app.buttons["photo.delete"].tap()
        XCTAssertTrue(app.confirmRemoval("photo.delete.confirm"), "removing a photo did not ask first")
        XCTAssertTrue(waitForLabel(of: tile(0), prefix: "Photo 1, Back, Cover"), tile(0).label)
        XCTAssertFalse(tile(2).exists)

        app.buttons["draft.more"].tap()
        let deleteDraft = app.buttons["Delete draft"]
        XCTAssertTrue(deleteDraft.waitForExistence(timeout: 5))
        deleteDraft.tap()
        let word = app.textFields["removal.word"]
        // On CI a tap on the menu while it was still opening was lost: the menu stayed open and
        // the confirmation never came, so the item is tapped again while it is still there.
        if !word.waitForExistence(timeout: 5), deleteDraft.exists {
            deleteDraft.tap()
        }
        XCTAssertTrue(app.confirmRemoval("draft.delete.confirm"), "deleting a draft did not ask first")
        XCTAssertTrue(app.staticTexts["Take photos once"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["draft.row"].exists)
    }

    private func waitForLabel(of element: XCUIElement, prefix: String, timeout: TimeInterval = 5) -> Bool {
        waitForLabel(of: element, matching: NSPredicate(format: "label BEGINSWITH %@", prefix), timeout: timeout)
    }

    private func waitForLabel(of element: XCUIElement, matching predicate: NSPredicate, timeout: TimeInterval) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }
}

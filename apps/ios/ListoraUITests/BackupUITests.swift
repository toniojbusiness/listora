import XCTest

/// The Backup screen against the local stack (docs/features/backups.md): "Back up now" makes the
/// small backup for the share sheet and the full one after a password typed twice, with the
/// warning that a lost password means a lost backup; the full one is kept on the device; and
/// the weekly backup turns on with a password, makes this week's at once, and turns off again.
/// What is inside each zip, and that the full one opens only with its password, is the package
/// tests' to check (`BackupFeatureTests`): a UI test cannot read the app's files. Every client
/// and item is invented, and made for the test.
///
/// With `LISTORA_SCREENSHOT_DIR` (from `TEST_RUNNER_LISTORA_SCREENSHOT_DIR`) it also saves a
/// screenshot of each step there, as `<ipad|iphone>-backup-<step>.png`.
@MainActor
final class BackupUITests: XCTestCase {
    private let app = XCUIApplication()
    private let password = "invented horse 9!"

    /// The simulator is an iPad. The test may ask what it drives; the app never does.
    private var isPad: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }

    override func setUp() async throws {
        continueAfterFailure = false
    }

    func testBackUpNowMakesTheSmallBackupAndTheFullOneLockedWithAPassword() async throws {
        let stack = try E2EStack.fromEnvironment()
        // An item with processed photos, so the full backup has photos to fetch.
        _ = try await stack.seedReadyItem()
        try launch(signedInTo: stack)
        try openBackup()
        try require(app.descendants(matching: .any)["backup.passwordWarning"].exists, "no lost-password warning")
        try shot("screen")

        // The small one: made, then offered to the share sheet.
        app.buttons["backup.small.make"].tap()
        let shareSmall = app.buttons["backup.small.share"]
        try require(shareSmall.waitForExistence(timeout: 30), "the small backup was not made")
        let smallDetail = app.staticTexts["backup.small.detail"]
        try require(smallDetail.label.hasPrefix("Listora records "), smallDetail.label)
        try shot("small-made")

        // The full one asks for a password, twice, and says a lost one cannot be recovered.
        app.buttons["backup.full.make"].tap()
        let field = app.secureTextFields["backup.password.field"]
        try require(field.waitForExistence(timeout: 10), "the password sheet did not open")
        try require(app.descendants(matching: .any)["backup.passwordWarning"].exists, "no warning on the sheet")
        let submit = app.buttons["backup.password.submit"]
        XCTAssertFalse(submit.isEnabled)
        field.tap()
        field.typeText(password)
        let again = app.secureTextFields["backup.password.again"]
        again.tap()
        again.typeText("something else")
        // Two passwords that differ keep Back up off. The line under the field that says so is
        // read with the field (its hint), so it is in the picture and not an element of its own.
        XCTAssertFalse(submit.isEnabled)
        try shot("password-mismatch")
        clear(again)
        again.typeText(password)
        try require(
            submit.wait(until: NSPredicate(format: "isEnabled == true"), timeout: 5),
            "Back up stays off with the same password typed twice (the second field holds "
                + "\((again.value as? String)?.count ?? 0) characters of \(password.count))",
        )
        try shot("password")
        submit.tap()

        // Made behind the sheet: its photos fetched, the zip kept on the device.
        let shareFull = app.buttons["backup.full.share"]
        try require(scroll(to: shareFull, timeout: 90), "the full backup was not made")
        let fullDetail = app.staticTexts["backup.full.detail"]
        try require(fullDetail.label.hasPrefix("Listora full backup "), fullDetail.label)
        try require(fullDetail.label.contains("Kept on this device."), fullDetail.label)
        let kept = keptRows()
        try require(scroll(to: kept.firstMatch), "the full backup is not listed as kept")
        XCTAssertEqual(kept.count, 1)
        // The password was kept for the weekly backup, as the sheet's switch said.
        let weekly = app.descendants(matching: .any)["backup.weekly.status"]
        try require(weekly.label.hasPrefix("Weekly backup is on"), weekly.label)
        try shot("full-made")
    }

    func testTheWeeklyBackupTurnsOnMakesThisWeeksAndTurnsOff() async throws {
        let stack = try E2EStack.fromEnvironment()
        _ = try await stack.seedReadyItem()
        try launch(signedInTo: stack)
        try openBackup()
        let status = app.descendants(matching: .any)["backup.weekly.status"]
        try require(scroll(to: status), "no weekly backup section")
        try require(status.label.hasPrefix("Weekly backup is off"), status.label)
        try require(scroll(to: app.staticTexts["backup.kept.empty"]), "a backup is kept before any was made")

        // On, with a password: this week's is made at once.
        app.buttons["backup.weekly.on"].tap()
        let field = app.secureTextFields["backup.password.field"]
        try require(field.waitForExistence(timeout: 10), "the password sheet did not open")
        field.tap()
        field.typeText(password)
        let again = app.secureTextFields["backup.password.again"]
        again.tap()
        again.typeText(password)
        app.buttons["backup.password.submit"].tap()
        try require(field.waitForNonExistence(timeout: 10), "the password was not saved")
        try require(status.label.hasPrefix("Weekly backup is on"), status.label)
        let kept = keptRows()
        try require(scroll(to: kept.firstMatch, timeout: 90), "this week's backup was not made")
        XCTAssertEqual(kept.count, 1)
        try shot("weekly-on")

        // Off again: the password goes, the backup stays.
        let off = app.buttons["backup.weekly.off"]
        try require(scroll(to: off), "no Turn off button")
        off.tap()
        // The confirmation's own button, not the one that asked for it, which reads the same
        // (an iPad shows the confirmation beside it, an iPhone under it).
        let confirm = app.buttons.matching(
            NSPredicate(format: "label == %@ AND identifier != %@", "Turn off", "backup.weekly.off"),
        ).firstMatch
        try require(confirm.waitForExistence(timeout: 5), "turning off was not confirmed first")
        confirm.tap()
        try require(app.buttons["backup.weekly.on"].waitForExistence(timeout: 5), "the weekly backup stayed on")
        try require(status.label.hasPrefix("Weekly backup is off"), status.label)
        XCTAssertEqual(keptRows().count, 1)
        try shot("weekly-off")
    }

    // MARK: Helpers

    /// Starts signed in with no local data: no backup kept and no saved password from another run.
    private func launch(signedInTo stack: E2EStack) throws {
        app.launchEnvironment = [
            "LISTORA_RESET_LOCAL_DATA": "1",
            "LISTORA_DEV_API_BASE_URL": stack.apiURL.absoluteString,
            "LISTORA_DEV_ACCESS_TOKEN": stack.token,
            "LISTORA_DEV_ACCESS_EMAIL": stack.email,
        ]
        app.launchQuietly()
        try require(app.waitForToday(), "Today did not load")
    }

    /// Settings > Business > Backup: Settings is the sidebar's own row in a wide window, the
    /// header's avatar in a narrow one.
    private func openBackup() throws {
        let sidebarRow = app.buttons["sidebar.settings"]
        if sidebarRow.exists {
            sidebarRow.tap()
        } else {
            app.buttons["settings.open"].firstMatch.tap()
        }
        let row = app.buttons["settings.business.backup"]
        try require(scroll(to: row), "no Backup row in Settings")
        row.tap()
        try require(app.navigationBars["Backup"].waitForExistence(timeout: 10), "the Backup screen did not open")
    }

    /// The full backups listed under "Kept on this device".
    private func keptRows() -> XCUIElementQuery {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "backup.kept.Listora full backup"))
    }

    /// Empties a field. The tap is at the field's end: on an iPad a tap in its middle puts the
    /// cursor among the characters, and deleting from there leaves the ones after it.
    private func clear(_ field: XCUIElement) {
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40))
    }

    /// Scrolls down to the element, for as long as `timeout` when it takes time to appear (a
    /// backup being made). Settings builds its rows as they scroll in, so the Backup row does
    /// not exist until it is near (an iPad's Settings sheet is shorter than an iPhone's): the
    /// swipes go on whether or not the element exists yet.
    private func scroll(to element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date(timeIntervalSinceNow: timeout)
        repeat {
            if app.scroll(to: element, swipes: 6) {
                return true
            }
        } while Date() < deadline
        return false
    }

    private func shot(_ name: String, settle: TimeInterval = 1.5) throws {
        guard let path = ProcessInfo.processInfo.environment["LISTORA_SCREENSHOT_DIR"], !path.isEmpty else { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: settle))
        let directory = URL(filePath: path, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = "\(isPad ? "ipad" : "iphone")-backup-\(name).png"
        let screenshot = XCUIScreen.main.screenshot()
        try screenshot.pngRepresentation.write(to: directory.appending(path: file))
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = file
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

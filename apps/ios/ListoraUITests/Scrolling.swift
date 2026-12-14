import XCTest

extension XCUIApplication {
    /// What the app calls the device it runs on in its words ("Runs on this iPad"): the test may
    /// ask what it drives; the app's layout never does.
    static var deviceName: String {
        UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
    }

    /// Waits for Today on a launch against the local stack: its count of cards, or "You're all
    /// caught up" where the stack's account has nothing to do (a test run alone, on a fresh
    /// stack).
    func waitForToday(timeout: TimeInterval = 20) -> Bool {
        descendants(matching: .any)
            .matching(NSPredicate(format: "identifier IN %@", ["today.count", "today.caughtUp"]))
            .firstMatch
            .waitForExistence(timeout: timeout)
    }

    /// Scrolls until `element` can be tapped, and says whether it can. A list builds its rows as
    /// they scroll in, so one far down does not exist yet: the swipes go on whether or not it
    /// does, which matters most in an iPad's sheets, shorter than an iPhone's screen. `container`
    /// is what is swiped: the sidebar for one of its rows, and by default the window, whose middle
    /// is the frontmost screen or sheet. `down` scrolls back towards the top.
    func scroll(
        to element: XCUIElement,
        in container: XCUIElement? = nil,
        down: Bool = false,
        swipes: Int = 20,
    ) -> Bool {
        let surface = container ?? self
        for _ in 0 ..< swipes {
            if element.waitForExistence(timeout: 1), element.isHittable {
                return true
            }
            if down {
                surface.swipeDown()
            } else {
                surface.swipeUp()
            }
        }
        return element.waitForExistence(timeout: 2) && element.isHittable
    }
}

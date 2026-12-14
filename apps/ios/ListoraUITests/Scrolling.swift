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
    /// is the frontmost screen or sheet. `down` scrolls back towards the top. A row that stops
    /// under an iPhone's tab rail is brought clear of it: XCUITest calls it hittable there, and
    /// the tap lands on the rail.
    func scroll(
        to element: XCUIElement,
        in container: XCUIElement? = nil,
        down: Bool = false,
        swipes: Int = 20,
    ) -> Bool {
        let surface = container ?? self
        for _ in 0 ..< swipes {
            if element.waitForExistence(timeout: 1), element.isHittable {
                let covered = depthUnderRail(of: element)
                if covered <= 0 {
                    return true
                }
                // A short drag, by what the rail covers: a swipe would carry the row off the top.
                let start = coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
                start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -(covered + 40))))
            } else if down {
                surface.swipeDown()
            } else {
                surface.swipeUp()
            }
        }
        return element.waitForExistence(timeout: 2) && element.isHittable && depthUnderRail(of: element) <= 0
    }

    /// How far `element` reaches under the tab rail, in points; zero or less when it is clear of
    /// it, or the window has no rail in front (an iPad's sidebar, a sheet over the tabs).
    private func depthUnderRail(of element: XCUIElement) -> CGFloat {
        let rail = tabRail
        guard rail.exists, rail.isHittable else { return 0 }
        return element.frame.maxY - rail.frame.minY
    }
}

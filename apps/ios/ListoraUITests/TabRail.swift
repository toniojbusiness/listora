import XCTest

extension XCUIApplication {
    /// The app's tab bar: DesignSystem's `TabRail`, drawn by the app in place of the system tab
    /// bar, so `tabBars` does not find it. Each tab is a button named by its title, the current one
    /// selected, with its badge as the value.
    var tabRail: XCUIElement {
        otherElements["tabRail"]
    }

    /// The side list a wide window (an iPad's) has in place of the tab rail: the five areas, the
    /// clients, and the seller's profile.
    var sidebar: XCUIElement {
        otherElements["sidebar"]
    }

    /// Waits for the signed-in app's frame, whichever the window has: the sidebar in a wide one,
    /// the tab rail in a narrow one.
    func waitForShell(timeout: TimeInterval = 10) -> Bool {
        let deadline = Date(timeIntervalSinceNow: timeout)
        repeat {
            if tabRail.exists || sidebar.exists {
                return true
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
        } while Date() < deadline
        return tabRail.exists || sidebar.exists
    }

    /// The button of one of the five areas ("Today", "Inventory", "Add", "Tasks", "Sales"): the
    /// sidebar's row in a wide window, the rail's tab in a narrow one.
    func areaButton(_ title: String) -> XCUIElement {
        (sidebar.exists ? sidebar : tabRail).buttons[title]
    }
}

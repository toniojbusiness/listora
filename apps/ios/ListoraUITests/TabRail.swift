import XCTest

extension XCUIApplication {
    /// The app's tab bar: DesignSystem's `TabRail`, drawn by the app in place of the system tab
    /// bar, so `tabBars` does not find it. Each tab is a button named by its title, the current one
    /// selected, with its badge as the value. A narrow window (an iPhone's) has it.
    var tabRail: XCUIElement {
        otherElements["tabRail"]
    }

    /// The side list a wide window (an iPad's) has in place of the tab rail: the five areas, the
    /// clients, and the seller's profile.
    var sidebar: XCUIElement {
        otherElements["sidebar"]
    }

    /// The signed-in app's frame, whichever the window has: the sidebar or the tab rail. Both name
    /// the five areas as buttons, the current one selected, with its badge as the value, so a test
    /// of the areas goes through this and holds on an iPhone and on an iPad alike.
    var shell: XCUIElement {
        shellFrames.firstMatch
    }

    /// The button of one of the five areas ("Today", "Inventory", "Add", "Tasks", "Sales"): the
    /// sidebar's row in a wide window, the rail's tab in a narrow one.
    func areaButton(_ title: String) -> XCUIElement {
        shellFrames.buttons[title]
    }

    /// Waits for the signed-in app's frame.
    func waitForShell(timeout: TimeInterval = 10) -> Bool {
        shell.waitForExistence(timeout: timeout)
    }

    private var shellFrames: XCUIElementQuery {
        otherElements.matching(NSPredicate(format: "identifier IN %@", ["tabRail", "sidebar"]))
    }
}

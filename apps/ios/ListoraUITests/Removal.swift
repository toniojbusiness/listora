import XCTest

extension XCUIApplication {
    /// Answers the question Listora asks before a removal (`RemovalConfirmation`): waits for it,
    /// types the word it asks for, and taps its button `choice`. False when the question never
    /// came, the word could not be typed, or the button stayed off.
    func confirmRemoval(_ choice: String, timeout: TimeInterval = 5) -> Bool {
        let word = textFields["removal.word"]
        guard word.waitForExistence(timeout: timeout) else { return false }
        let button = buttons[choice].firstMatch
        // The button that goes ahead waits for the word.
        guard button.waitForExistence(timeout: timeout), !button.isEnabled,
              word.typeChecked("remove"),
              button.wait(until: NSPredicate(format: "isEnabled == true"), timeout: timeout)
        else { return false }
        button.tap()
        return true
    }
}

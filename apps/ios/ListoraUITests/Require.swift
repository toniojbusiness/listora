import XCTest

/// A check that failed and ended the test.
struct RequirementFailed: Error, CustomStringConvertible {
    let description: String
}

extension XCTestCase {
    /// Fails the test and ends it when `condition` is false. `continueAfterFailure = false` does
    /// not stop an `async` test: after a failed assertion it runs on, and every later wait then
    /// runs out its timeout. On CI that turned one failed step into a test that hit its 5-minute
    /// allowance, hiding the step that broke. `async` UI tests check their steps with
    /// `try require(...)` instead.
    func require(
        _ condition: Bool,
        _ message: @autoclosure () -> String = "",
        file: StaticString = #filePath,
        line: UInt = #line,
    ) throws {
        guard condition else {
            let message = message()
            XCTFail(message, file: file, line: line)
            throw RequirementFailed(description: message.isEmpty ? "a required check failed" : message)
        }
    }
}

extension XCUIElement {
    /// Types `text` into this empty field and checks that the field holds it, typing it again
    /// when it doesn't. CI's simulator keyboard sometimes takes only the first keys of a
    /// `typeText` (a task's link field once held "ht" of a whole URL, so its Done stayed off).
    func typeChecked(_ text: String, attempts: Int = 3) -> Bool {
        for _ in 0 ..< attempts {
            // A tap while its sheet is still coming up is dropped, and typing into a field
            // without the focus fails the test outright: tap until the field has it.
            guard tapForFocus() else { continue }
            let typed = (value as? String) ?? ""
            let placeholder = placeholderValue ?? ""
            if typed != text {
                let length = typed == placeholder ? 0 : typed.count
                typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: length) + text)
            }
            if (value as? String) == text {
                return true
            }
        }
        return false
    }

    /// Waits until the element answers `predicate` ("isEnabled == true"). Not `async`: XCTest's
    /// waiter is not for asynchronous code, and an `async` test waits through here.
    func wait(until predicate: NSPredicate, timeout: TimeInterval = 10) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: self)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    /// Taps the field until it has the keyboard's focus; false when it never takes it.
    func tapForFocus(attempts: Int = 4) -> Bool {
        for _ in 0 ..< attempts {
            tap()
            let focused = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "hasKeyboardFocus == true"),
                object: self,
            )
            if XCTWaiter().wait(for: [focused], timeout: 2) == .completed {
                return true
            }
        }
        return false
    }
}

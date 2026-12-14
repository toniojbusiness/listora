import XCTest

extension XCUIApplication {
    /// The system code (`AJ-000184`) of the item an element is about. No screen shows the system
    /// code any more: the seller sees an item's client code or none (docs/features/clients.md).
    /// The tests still need it to find an item's rows and to ask the server about it, so the
    /// elements that are about one item end their identifier with it, as `inventory.row.AJ-000184`
    /// always has: `review.item.AJ-000184`, `saved.item.AJ-000184`, `batchSummary.item.0.AJ-000184`.
    func systemCode(after prefix: String, timeout: TimeInterval = 15) -> String? {
        let element = descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix))
            .firstMatch
        guard element.waitForExistence(timeout: timeout) else { return nil }
        let code = String(element.identifier.dropFirst(prefix.count))
        return code.isEmpty ? nil : code
    }
}

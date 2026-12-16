import DesignSystem
import Foundation
import ListoraAPI
import Testing
@testable import TodayFeature

/// Today's card about a listing its marketplace shows as sold while Listora has no sale of it
/// (docs/features/imports.md, "Listings that left the shop"): the server's words, the card's
/// icon, and the item its action opens.
struct SoldUnrecordedCardTests {
    /// Noon on Sunday, 25 October 2026, in UTC.
    private let now = Date(timeIntervalSince1970: 1_792_929_600)

    @Test
    func `a listing that shows as sold with no sale asks where it sold, and opens the item`() throws {
        let content = try TodayCardContent(
            card(
                id: "sold_unrecorded:listing-1",
                kind: "sold_unrecorded",
                urgency: "high",
                title: "Where did Plaid skirt sell?",
                detail: "Depop shows its listing as sold, but Listora has no sale for it.",
                extra: ["item": ["id": "item-1", "sku": "AJ-000001", "title": "Plaid skirt"]],
            ),
            now: now,
        )
        #expect(content.title == "Where did Plaid skirt sell?")
        #expect(content.detail == "Depop shows its listing as sold, but Listora has no sale for it.")
        #expect(content.systemImage == "questionmark.circle.fill")
        #expect(content.iconTone == .actionNeeded)
        #expect(content.urgency == .init(label: "Soon", tone: .neutral))
        #expect(content.facts.isEmpty)
        #expect(content.action == .init(label: "Open item", destination: .item(id: "item-1")))
    }
}

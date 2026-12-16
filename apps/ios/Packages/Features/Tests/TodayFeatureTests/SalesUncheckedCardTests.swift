import DesignSystem
import Foundation
import ListoraAPI
import Testing
@testable import TodayFeature

/// Today's card about a shop whose sales Listora last checked more than a day ago
/// (docs/features/today.md, "Sales not checked for a day"): the server's words, the card's icon,
/// and the marketplaces screen its action opens.
struct SalesUncheckedCardTests {
    /// Noon on Sunday, 25 October 2026, in UTC.
    private let now = Date(timeIntervalSince1970: 1_792_929_600)

    @Test
    func `a shop last checked days ago says so in the server's words, and opens the marketplaces`() throws {
        let content = try TodayCardContent(
            card(
                id: "sales_unchecked:connection-1",
                kind: "sales_unchecked",
                urgency: "high",
                title: "Depop sales were last checked 2 days ago",
                detail: "A sale on Depop since then isn't in Listora yet.",
                action: ["label": "Open Marketplaces", "destination": "marketplaces", "connectionId": "connection-1"],
            ),
            now: now,
        )
        #expect(content.title == "Depop sales were last checked 2 days ago")
        #expect(content.detail == "A sale on Depop since then isn't in Listora yet.")
        #expect(content.systemImage == "clock.badge.exclamationmark")
        #expect(content.iconTone == .actionNeeded)
        #expect(content.urgency == .init(label: "Soon", tone: .neutral))
        #expect(content.status == nil)
        #expect(content.facts.isEmpty)
        #expect(content.action == .init(label: "Open Marketplaces", destination: .marketplaces))
    }
}

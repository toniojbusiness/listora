import Foundation
import Observation

/// Where the list's rows are on screen, and what the screen is asked to do about it, so that
/// rows added, removed, or changed above what she is looking at never move it
/// (docs/features/inventory.md, "A long list"). The screen reports its rows and its scrolling
/// (`InventoryListFollowing.swift`); ``InventoryListModel`` asks for a place each time it shows
/// another list.
@MainActor
@Observable
final class InventoryScroll {
    /// A row's top edge under the top of the list, and its height, in points.
    struct Span: Equatable {
        var top: Double
        var height: Double
    }

    struct Row: Equatable {
        var itemID: String
        var span: Span
    }

    enum Target: Equatable {
        /// The top of the list.
        case top
        /// The item where it stood.
        case row(Row)
    }

    /// Where the list is to stand. Numbered, so the same place asked for twice is two requests.
    struct Request: Equatable {
        var number: Int
        var target: Target
    }

    /// What a new list means for the screen.
    enum Change: Equatable {
        /// Nothing above what she is looking at changed.
        case none
        /// It is kept in place.
        case held
        /// She is scrolling: the new list waits until she stops, so it never fights her finger.
        case waits
    }

    private(set) var request: Request?
    /// Empty cells before the first item of the grid, fewer than a row of them. With three items
    /// added above her in a grid of four across, one keeps every item she sees in its own column.
    /// They are out of sight above her, and gone once she is back at the top.
    private(set) var leadingGaps = 0

    /// How many items a row of the grid holds; 1 in the list.
    @ObservationIgnored var columns = 1 {
        didSet {
            // Another width lays every row out again.
            if columns != oldValue, leadingGaps != 0 {
                leadingGaps = 0
            }
        }
    }

    /// Whether the list rests at its top, where a new item is shown, not kept out of sight.
    @ObservationIgnored var isAtTop = true
    @ObservationIgnored private(set) var isScrolling = false
    @ObservationIgnored private var spans: [String: Span] = [:]
    /// The rows as they last rested, for while another screen covers the list.
    @ObservationIgnored private var rested: [Row] = []

    func rowMoved(_ itemID: String, to span: Span) {
        spans[itemID] = span
    }

    func rowDisappeared(_ itemID: String) {
        spans[itemID] = nil
    }

    func startedScrolling() {
        isScrolling = true
    }

    func stoppedScrolling() {
        isScrolling = false
        rested = rows
    }

    /// Once she is back where the first row shows, the empty cells before it go.
    func closeGaps() {
        if leadingGaps != 0 {
            leadingGaps = 0
        }
    }

    /// Another list from its first page: it is shown from its top, or, with `row`, there.
    func start(at row: Row? = nil) {
        leadingGaps = 0
        isAtTop = row == nil
        spans = [:]
        rested = row.map { [$0] } ?? []
        ask(for: row.map(Target.row) ?? .top)
    }

    /// `new` is about to take the place of `old`: keeps what she is looking at where it is.
    func willShow(_ new: [ItemSummary], insteadOf old: [ItemSummary]) -> Change {
        guard !isAtTop, let row = topRow(in: new, from: old),
              let before = old.firstIndex(where: { $0.id == row.itemID }),
              let after = new.firstIndex(where: { $0.id == row.itemID }),
              old[..<before] != new[..<after]
        else { return .none }
        guard !isScrolling else { return .waits }
        leadingGaps = Self.remainder(leadingGaps + before - after, columns)
        ask(for: .row(row))
        return .held
    }

    /// Something other than the items is about to change above them (a banner): keeps what she is
    /// looking at where it is.
    func willChangeAbove(_ items: [ItemSummary]) {
        guard !isAtTop, !isScrolling, let row = topRow(in: items, from: items) else { return }
        ask(for: .row(row))
    }

    /// The topmost row she sees whole that is in both lists (else the lowest one that is cut off
    /// at the top), the first of its line.
    func topRow(in new: [ItemSummary], from old: [ItemSummary]) -> Row? {
        let live = spans.isEmpty ? rested : rows
        let kept = Set(new.map(\.id))
        let order = Dictionary(old.enumerated().map { ($1.id, $0) }) { first, _ in first }
        let candidates = live.filter { kept.contains($0.itemID) && order[$0.itemID] != nil }
        let whole = candidates.filter { $0.span.top >= -1 }
        if let top = whole.map(\.span.top).min() {
            return whole.filter { $0.span.top <= top + 1 }.min { order[$0.itemID] ?? 0 < order[$1.itemID] ?? 0 }
        }
        return candidates.max { $0.span.top < $1.span.top }
    }

    private var rows: [Row] {
        spans.map { Row(itemID: $0.key, span: $0.value) }
    }

    private func ask(for target: Target) {
        request = Request(number: (request?.number ?? 0) + 1, target: target)
    }

    private static func remainder(_ value: Int, _ divisor: Int) -> Int {
        let rest = value % max(divisor, 1)
        return rest < 0 ? rest + max(divisor, 1) : rest
    }
}

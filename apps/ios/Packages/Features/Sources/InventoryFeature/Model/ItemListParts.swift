import Foundation
import ListoraAPI

/// The Inventory list as it was read: one part to each page, in the list's order, which a later
/// read of the same stretch replaces (``InventoryListModel``). It keeps no state of the
/// screen's: only what the server answered, and where each item now is.
struct ItemListParts {
    /// A stretch of the list as one read answered it.
    struct Part {
        /// The place it starts after, the cursor it was read with; nil at the top of the list.
        let after: String?
        /// The place it ends at, the `nextCursor` of its read; nil when the list ended in it.
        var until: String?
        var items: [ItemSummary]
        /// The list's revision when it was read (``InventoryListModel``): a part read before
        /// the newest one may no longer be what the server has.
        var revision: Int
        /// Its turn among the reads: of two parts holding one item, the later read is right.
        var read: Int
        /// When the server answered it.
        var readAt: Date
        /// Whether a read of it is under way.
        var isReading = false
    }

    /// Where a loaded item is: its part, and its row among ``items``.
    struct Place {
        var part: Int
        var row: Int
    }

    private(set) var parts: [Part] = []
    /// Every loaded item once, in the list's order.
    private(set) var items: [ItemSummary] = []
    private(set) var places: [String: Place] = [:]
    private var reads = 0

    var isEmpty: Bool {
        parts.isEmpty
    }

    /// The place the next page starts after; nil when the list has ended, or nothing is loaded.
    var nextCursor: String? {
        parts.last?.until
    }

    /// When the oldest part shown was read.
    var oldestRead: Date? {
        parts.map(\.readAt).min()
    }

    /// The row she was at as it is to be shown now: the item where it stood, or, when it is
    /// gone, the item now in its row; nil with nothing to show.
    func row(at kept: InventoryPlace.Row) -> InventoryScroll.Row? {
        let index = places[kept.itemID]?.row ?? min(kept.index, items.count - 1)
        guard items.indices.contains(index), index > 0 else { return nil }
        return .init(itemID: items[index].id, span: .init(top: kept.top, height: kept.height))
    }

    /// The first page, in place of everything loaded.
    mutating func start(with page: ItemPage, revision: Int, at readAt: Date) {
        parts = []
        append(page, after: nil, revision: revision, at: readAt)
    }

    /// The page after the last part.
    mutating func append(_ page: ItemPage, after cursor: String?, revision: Int, at readAt: Date) {
        reads += 1
        parts.append(Part(
            after: cursor,
            until: page.nextCursor,
            items: Self.unique(page.items),
            revision: revision,
            read: reads,
            readAt: readAt,
        ))
        place()
    }

    /// A part read again: `rows` are the items between its two places now, and `until` where
    /// it ends (its own end, or a new one for the part the list had ended in).
    mutating func replace(_ index: Int, with rows: [ItemSummary], until: String?, revision: Int, at readAt: Date) {
        reads += 1
        parts[index].items = Self.unique(rows)
        parts[index].until = until
        parts[index].revision = revision
        parts[index].read = reads
        parts[index].readAt = readAt
        place()
    }

    mutating func setReading(_ isReading: Bool, part index: Int) {
        guard parts.indices.contains(index) else { return }
        parts[index].isReading = isReading
    }

    mutating func removeAll() {
        parts = []
        place()
    }

    /// ``items`` and ``places`` from ``parts``. An item read into two parts moved between the
    /// two reads: it is where the later read has it.
    private mutating func place() {
        var partOf: [String: Int] = [:]
        for (index, part) in parts.enumerated() {
            for item in part.items where partOf[item.id].map({ parts[$0].read < part.read }) ?? true {
                partOf[item.id] = index
            }
        }
        var flat: [ItemSummary] = []
        var places: [String: Place] = [:]
        for (index, part) in parts.enumerated() {
            for item in part.items where partOf[item.id] == index {
                places[item.id] = Place(part: index, row: flat.count)
                flat.append(item)
            }
        }
        items = flat
        self.places = places
    }

    /// The items of one answer, each once: one that moved while a part was read in several
    /// pages can be in two of them.
    private static func unique(_ items: [ItemSummary]) -> [ItemSummary] {
        var seen: Set<String> = []
        return items.filter { seen.insert($0.id).inserted }
    }
}

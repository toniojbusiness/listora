import Foundation
@testable import InventoryFeature

/// The server's inventory list, for a fake: rows in an order of their own, read by `cursor`,
/// `until`, and `limit` as `listItems` reads them. A cursor names a place in the order, not a
/// row, so it still stands once its row is gone.
struct FakeItemList: Sendable {
    private struct Row: Sendable {
        var place: Double
        var item: ItemSummary
    }

    private var rows: [Row]

    /// `items` in the list's order.
    init(_ items: [ItemSummary]) {
        rows = items.enumerated().map { Row(place: Double($0.offset + 1), item: $0.element) }
    }

    /// `count` invented items, `i1` first.
    init(count: Int) {
        self.init((1 ... count).map { Fixtures.summary(id: "i\($0)", sku: "AJ-\($0)") })
    }

    var ids: [String] {
        rows.map(\.item.id)
    }

    /// A new item at the top of the list.
    mutating func addFirst(_ item: ItemSummary) {
        rows.insert(Row(place: (rows.first?.place ?? 1) - 1, item: item), at: 0)
    }

    /// A new item right before the item `id`.
    mutating func add(_ item: ItemSummary, before id: String) {
        guard let index = rows.firstIndex(where: { $0.item.id == id }) else { return }
        let above = index == 0 ? rows[index].place - 1 : rows[index - 1].place
        rows.insert(Row(place: (above + rows[index].place) / 2, item: item), at: index)
    }

    /// A new item at the end of the list.
    mutating func addLast(_ item: ItemSummary) {
        rows.append(Row(place: (rows.last?.place ?? 0) + 1, item: item))
    }

    mutating func remove(_ id: String) {
        rows.removeAll { $0.item.id == id }
    }

    /// The item `id` as the server has it now, in the place it had.
    mutating func change(_ id: String, _ change: (inout ItemSummary) -> Void) {
        guard let index = rows.firstIndex(where: { $0.item.id == id }) else { return }
        change(&rows[index].item)
    }

    /// The item `id` moved to right before `other` (its place in the order changed).
    mutating func move(_ id: String, before other: String) {
        guard let item = rows.first(where: { $0.item.id == id })?.item else { return }
        remove(id)
        add(item, before: other)
    }

    func page(_ request: ItemPageRequest) -> ItemPage {
        let after = request.cursor.flatMap(Double.init) ?? -.infinity
        let until = request.until.flatMap(Double.init) ?? .infinity
        let between = rows.filter { $0.place > after && $0.place <= until }
        let page = between.prefix(request.limit)
        return ItemPage(
            items: page.map(\.item),
            nextCursor: between.count > request.limit ? page.last.map { String($0.place) } : nil,
            total: request.includesTotal ? rows.count : nil,
        )
    }
}

/// The list a fake service pages through, and what each read of it asked for.
final class FakeListReads: @unchecked Sendable {
    private let lock = NSLock()
    private var _list: FakeItemList?
    private var _requests: [ItemPageRequest] = []

    var list: FakeItemList? {
        get { lock.withLock { _list } }
        set { lock.withLock { _list = newValue } }
    }

    var requests: [ItemPageRequest] {
        lock.withLock { _requests }
    }

    func asked(_ request: ItemPageRequest) {
        lock.withLock { _requests.append(request) }
    }
}

extension FakeInventoryService {
    /// The server's list, read by `cursor`, `until`, and `limit` as `listItems` reads it; while
    /// it is set it answers in place of the scripted ``pages``.
    var list: FakeItemList? {
        get { listReads.list }
        set { listReads.list = newValue }
    }

    /// The part of the list every read asked for, in order.
    var pageRequests: [ItemPageRequest] {
        listReads.requests
    }
}

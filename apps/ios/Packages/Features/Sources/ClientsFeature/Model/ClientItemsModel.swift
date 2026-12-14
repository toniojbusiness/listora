import APIClient
import Core
import Foundation
import Observation

/// One list of items: every client's, one client's, the seller's own, or the ones not sorted
/// yet. It reads the whole list, page after page, because these lists are for cross-checking:
/// a list cut short would hide the very item being looked for. The server sorts (every client's
/// items by client and code, a client's by code), so the pages come in the order shown. A list
/// longer than ``maxItems`` stops there and says so.
@MainActor
@Observable
public final class ClientItemsModel {
    public enum Phase: Equatable {
        case idle
        case loading
        case loaded
        /// The list could not be read; `message` is safe to show. Items already read stay.
        case failed(message: String)
    }

    /// The most items a list reads: twenty pages.
    public static let maxItems = 2000

    public let filter: ClientItemsFilter
    public private(set) var phase: Phase = .idle
    /// Set while the items shown are the copy saved on this device, with no connection.
    public private(set) var savedCopy: SavedCopy?
    public private(set) var items: [ClientItem] = []
    /// True when the list has more items than ``maxItems``, so some are not shown.
    public private(set) var isCutShort = false

    private let service: any ClientsService
    private var generation = 0

    public init(filter: ClientItemsFilter, service: any ClientsService) {
        self.filter = filter
        self.service = service
    }

    /// The client's items that still wait for a code.
    public var itemsNeedingCode: [ClientItem] {
        items.filter(\.needsCode)
    }

    /// Reads the list from its start. A load that a later one overtook, or whose screen went
    /// away, leaves nothing behind.
    public func load() async {
        generation += 1
        let current = generation
        if items.isEmpty {
            phase = .loading
        }
        do {
            // The whole list is one read: kept on this device, and shown from there with no
            // connection, only as a whole (docs/features/offline.md).
            let read = try await OfflineRead.saved {
                var loaded: [ClientItem] = []
                var cursor: String?
                repeat {
                    let page = try await service.items(filter, cursor: cursor)
                    // Overtaken: this read ends here, and keeps nothing.
                    guard current == generation else { throw CancellationError() }
                    loaded += page.items
                    cursor = page.nextCursor
                } while cursor != nil && loaded.count < Self.maxItems
                return (items: loaded, hasMore: cursor != nil)
            }
            guard current == generation else { return }
            savedCopy = SavedCopy(savedAt: read.savedAt)
            items = Self.linedUp(read.value.items, filter: filter)
            isCutShort = read.value.hasMore
            phase = .loaded
        } catch {
            guard current == generation else { return }
            // The screen that asked went away, or asked again: that is not a failure to show.
            if Task.isCancelled {
                phase = items.isEmpty ? .idle : .loaded
            } else {
                phase = .failed(message: error.message)
            }
        }
    }

    /// Shows items the server just answered (a move, a new code) without waiting for a reload.
    public func replace(_ changed: [ClientItem]) {
        let byID = Dictionary(changed.map { ($0.id, $0) }) { _, latest in latest }
        items = Self.linedUp(items.compactMap { item in
            guard let latest = byID[item.id] else { return item }
            return Self.belongs(latest, to: filter) ? latest : nil
        }, filter: filter)
    }

    /// One client's items line up by code, the ones still without a code first, since those need
    /// the seller: the server's order with the uncoded ones brought up from its end. Every other
    /// list keeps the server's order: every client's items by client and code, the seller's own
    /// and the unsorted ones newest first.
    nonisolated static func linedUp(_ items: [ClientItem], filter: ClientItemsFilter) -> [ClientItem] {
        guard case .client = filter else { return items }
        return items.enumerated().sorted { left, right in
            switch (left.element.codeNumber, right.element.codeNumber) {
            case (nil, nil): left.offset < right.offset
            case (nil, _): true
            case (_, nil): false
            case let (first?, second?): first == second ? left.offset < right.offset : first < second
            }
        }
        .map(\.element)
    }

    nonisolated static func belongs(_ item: ClientItem, to filter: ClientItemsFilter) -> Bool {
        switch filter {
        case .clients: item.ownership == .client
        case let .client(id): item.ownership == .client && item.client?.id == id
        case .own: item.ownership == .own
        case .unsorted: item.ownership == .unsorted
        }
    }
}

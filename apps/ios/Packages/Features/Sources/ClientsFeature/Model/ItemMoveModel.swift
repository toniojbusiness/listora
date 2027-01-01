import APIClient
import Foundation
import Observation

/// What a move did.
public struct ItemMoveOutcome: Equatable, Sendable {
    /// The items as they are now, in the order they were named.
    public let moved: [ClientItem]
    public let destination: ItemDestination
    /// The client they went to; nil for the seller's own.
    public let client: Client?

    /// The moved items that still wait for a code: the seller chose to type them.
    public var itemsNeedingCode: [ClientItem] {
        moved.filter(\.needsCode)
    }

    /// "3 items moved to Client 1", "1 item moved to My own".
    public var summary: String {
        let items = moved.count == 1 ? "1 item" : "\(moved.count) items"
        return "\(items) moved to \(client?.reference.label ?? "My own")"
    }
}

/// Moving items to a client or to the seller's own: sorting what waits under "To sort", or
/// changing whose an item is. To a client the items take the next codes in the order they are
/// named, or wait for the codes the seller wrote down, as the seller chooses.
@MainActor
@Observable
public final class ItemMoveModel: Identifiable {
    nonisolated public let id = UUID()
    /// The items still to move, in order.
    public private(set) var items: [ClientItem]
    public var destination: ItemDestination?
    /// To a client: give each item the client's next code. Off, they wait for typed codes.
    public var givesNextCodes = true
    public private(set) var isMoving = false
    /// Why the last move failed, safe to show; items moved before it stay moved.
    public private(set) var failure: String?

    private let directory: ClientDirectoryModel
    private let service: any ClientsService
    private var moved: [ClientItem] = []
    /// The key of the batch being sent, kept until it goes through.
    private var batchKey = UUID().uuidString

    public init(items: [ClientItem], directory: ClientDirectoryModel, service: any ClientsService) {
        self.items = items
        self.directory = directory
        self.service = service
    }

    /// Where the items can go: every client by number, and the seller's own. Not where a single
    /// item already is.
    public var clients: [Client] {
        directory.clients.filter { client in
            !(items.count == 1 && items.first?.client?.id == client.id)
        }
    }

    public var offersOwn: Bool {
        !(items.count == 1 && items.first?.ownership == .own)
    }

    public var destinationClient: Client? {
        guard case let .client(id) = destination else { return nil }
        return directory.client(id: id)
    }

    /// "JR045", or "JR045 to JR047" for several: the codes the items would take.
    public var nextCodesText: String? {
        guard let client = destinationClient else { return nil }
        let count = items.count { $0.client?.id != client.id || $0.code == nil }
        guard count > 1, let first = ClientRules.typedCode(client.nextCode, letters: client.codeLetters).value,
              let number = Int(first.dropFirst(client.codeLetters.count))
        else { return client.nextCode }
        return "\(first) to \(ClientRules.formatCode(letters: client.codeLetters, number: number + count - 1))"
    }

    public var canMove: Bool {
        destination != nil && !items.isEmpty && !isMoving
    }

    /// The codes the move takes away for good: an item that changes hands loses the code it had
    /// from its client (`setItemsOwner`). None while no destination is chosen.
    public var codesLost: [String] {
        guard let destination else { return [] }
        return items.compactMap { item in
            if case let .client(id) = destination, item.client?.id == id {
                return nil
            }
            return item.code
        }
    }

    /// Moves the items, a batch at a time in order, and answers what moved once all have. A
    /// batch that fails stops the move: the ones before it stay moved, and Move tries the rest.
    public func move() async -> ItemMoveOutcome? {
        guard canMove, let destination else { return nil }
        isMoving = true
        failure = nil
        defer { isMoving = false }
        while !items.isEmpty {
            let batch = Array(items.prefix(ClientsLimits.itemsPerMove))
            do {
                moved += try await service.move(
                    itemIDs: batch.map(\.id),
                    to: destination,
                    assignCodes: givesNextCodes,
                    idempotencyKey: batchKey,
                )
                items.removeFirst(batch.count)
                batchKey = UUID().uuidString
            } catch {
                failure = moved.isEmpty
                    ? error.message
                    : "\(moved.count) moved, \(items.count) still to go. \(error.message)"
                if !moved.isEmpty {
                    await directory.itemsChanged()
                }
                return nil
            }
        }
        await directory.itemsChanged()
        // After the clients were read again, so the client's next code is the one that follows.
        return ItemMoveOutcome(moved: moved, destination: destination, client: destinationClient)
    }
}

/// The items the seller ticked in a list, kept in the list's own order.
public struct ItemSelection: Equatable, Sendable {
    public private(set) var ids: Set<String> = []

    public init() {}

    public var count: Int {
        ids.count
    }

    public var isEmpty: Bool {
        ids.isEmpty
    }

    public func contains(_ item: ClientItem) -> Bool {
        ids.contains(item.id)
    }

    public mutating func toggle(_ item: ClientItem) {
        if ids.remove(item.id) == nil {
            ids.insert(item.id)
        }
    }

    public mutating func selectAll(_ items: [ClientItem]) {
        ids = Set(items.map(\.id))
    }

    public mutating func clear() {
        ids = []
    }

    /// Drops the ticks of items no longer in the list (moved, or gone).
    public mutating func keep(only items: [ClientItem]) {
        ids.formIntersection(items.map(\.id))
    }

    /// The ticked items, in the list's order.
    public func chosen(from items: [ClientItem]) -> [ClientItem] {
        items.filter { ids.contains($0.id) }
    }
}

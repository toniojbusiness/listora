import APIClient
import Foundation
import Observation

/// The codes of several items of one client, after the seller moved them and chose to type the
/// codes already written down: each item has its own field, and whatever is left can take the
/// client's next codes in one go, in the order shown.
@MainActor
@Observable
public final class ItemCodesModel: Identifiable {
    private let owner: Client
    public let entries: [ItemCodeModel]
    public private(set) var isAssigning = false
    /// Why giving the next codes failed, safe to show; codes given before it stay.
    public private(set) var failure: String?

    private let directory: ClientDirectoryModel
    private let service: any ClientsService

    public init(items: [ClientItem], client: Client, directory: ClientDirectoryModel, service: any ClientsService) {
        owner = client
        self.directory = directory
        self.service = service
        entries = items.map { ItemCodeModel(item: $0, client: client, directory: directory, service: service) }
    }

    nonisolated public var id: String {
        owner.id
    }

    /// The client whose items these are, as they are now.
    public var client: Client {
        directory.client(id: owner.id) ?? owner
    }

    /// The items still without a code.
    public var waiting: [ItemCodeModel] {
        entries.filter { $0.item.code == nil }
    }

    /// Gives every item still without a code the client's next one, in the order shown; true
    /// once all have one. The items stay the client's, so nothing else about them changes.
    public func giveNextCodes() async -> Bool {
        guard !isAssigning, !waiting.isEmpty else { return false }
        isAssigning = true
        failure = nil
        defer { isAssigning = false }
        var remaining = waiting
        while !remaining.isEmpty {
            let batch = Array(remaining.prefix(ClientsLimits.itemsPerMove))
            do {
                let coded = try await service.move(
                    itemIDs: batch.map(\.id),
                    to: .client(client.id),
                    assignCodes: true,
                    idempotencyKey: UUID().uuidString,
                )
                let byID = Dictionary(coded.map { ($0.id, $0) }) { _, latest in latest }
                for entry in batch {
                    if let latest = byID[entry.id] {
                        entry.adopt(latest)
                    }
                }
                remaining.removeFirst(batch.count)
            } catch {
                failure = error.message
                break
            }
        }
        await directory.itemsChanged()
        return failure == nil
    }
}

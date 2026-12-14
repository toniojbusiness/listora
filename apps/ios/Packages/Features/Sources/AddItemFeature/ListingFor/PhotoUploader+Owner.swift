import APIClient
import Foundation

/// The upload queue's part in "Listing for" (docs/features/batch.md): an item is created as its
/// draft's owner's, the code the server gave a client's item is kept with the draft, and an item
/// the server made without its owner is moved to them.
extension PhotoUploader {
    /// A draft's server item: created as its owner's, or, once it exists without them, moved.
    func createOrMoveItem(_ work: UploadWork, for draft: DraftRecord?) async throws {
        if case .setOwner = work {
            try await setOwner(for: draft)
        } else {
            try await createItem(for: draft)
        }
    }

    /// Records what creating a draft's item came to: the item, with the code the server gave a
    /// client's and whether it is the draft's owner's; or the server's refusal of that owner,
    /// which waits for the seller to choose again.
    func record(_ creation: ItemCreation, for draftID: String) throws {
        switch creation {
        case let .created(item):
            try store.updateDraft(draftID) { record in
                record.serverItemID = item.id
                record.sku = item.sku
                record.clientCode = item.clientCode
                record.ownerSynced = record.owner.map(item.owner.matches) ?? true
                record.ownerRefused = false
                record.retry = RetryState()
            }
        case let .ownerRefused(refusal):
            log.error("The server refused an item's owner: \(String(describing: refusal), privacy: .public)")
            try store.updateDraft(draftID) { record in
                record.ownerRefused = true
                record.retry.failure = refusal.message
                record.retry.retryAt = nil
            }
        }
    }

    /// Makes a draft's server item its owner's: the server created it without one.
    func setOwner(for draft: DraftRecord?) async throws {
        guard let draft, let itemID = draft.serverItemID, let owner = draft.owner else { return }
        let item: CreatedItem
        do {
            item = try await api.setOwner(itemID: itemID, owner: owner)
        } catch {
            recordDraftFailure(draft.id, error)
            return
        }
        try store.updateDraft(draft.id) { record in
            guard record.owner == owner else { return }
            record.clientCode = item.clientCode
            record.ownerSynced = true
            record.retry = RetryState()
        }
    }
}

import Foundation

/// "Listing for" in the Add Item tab (docs/features/batch.md): whose a new draft or batch is, and
/// changing whose a draft or a whole bag is while that can still be said on this iPhone.
extension AddItemModel {
    /// Whose a draft or a batch started now is: the "Listing for" choice, or the seller's own.
    var newItemOwner: ListingOwner {
        listingFor?.owner ?? .own
    }

    /// The account has clients and the seller has not said yet whose the next items are: adding
    /// waits for the choice.
    var needsListingFor: Bool {
        listingFor?.needsChoice == true
    }

    /// Whether a row says "My own" on the seller's own draft: only where there are clients to
    /// tell it apart from.
    var showsOwnTag: Bool {
        listingFor?.isShown == true
    }

    /// Says whose a draft is, while nothing of it is in Listora yet, or Listora refused it for
    /// its owner.
    func setOwner(_ owner: ListingOwner, ofDraft draftID: String) {
        changeOwner { try $0.setOwner(owner, ofDraft: draftID) }
    }

    /// Says whose a whole bag is: the batch and every item confirmed in it, while each of them
    /// can still change.
    func setOwner(_ owner: ListingOwner, ofBatch batchID: String) {
        changeOwner { try $0.setOwner(owner, ofBatch: batchID) }
    }

    private func changeOwner(_ change: (DraftStore) throws -> Bool) {
        do {
            guard try change(store) else {
                errorMessage = "These items are already in Listora. Move them on their client's page instead."
                return
            }
        } catch {
            show(error)
            return
        }
        let uploader = uploader
        Task { await uploader.wake() }
    }
}

import Core
import DesignSystem
import SwiftUI

/// "Listing for" on a batch (docs/features/batch.md): whose the bag is, and changing it while
/// every item of it can still change.
extension BatchModel {
    /// What the seller can do about an item whose upload stopped: choose who it is for when
    /// Listora refused its owner, or try the upload again.
    static func action(for summary: DraftUploadSummary, draftID: String) -> BatchItemRow.Action? {
        if summary.needsOwner {
            return .chooseOwner
        }
        return summary.canRetry ? .retryUpload(draftID: draftID) : nil
    }

    /// Says whose the whole bag is: the batch and every item confirmed in it.
    func setOwner(_ owner: ListingOwner) {
        do {
            guard try store.setOwner(owner, ofBatch: batchID) else {
                errorMessage = "These items are already in Listora. Move them on their client's page instead."
                return
            }
        } catch {
            errorMessage = "Listora couldn't save that on this \(ThisDevice.name). Try again."
            return
        }
        let uploader = uploader
        Task { await uploader.wake() }
    }
}

/// Whose a batch is, pinned at the top of its screens the whole time the seller checks the bag,
/// with Change while the bag's owner can still be said on this iPhone. Nothing for the seller's
/// own bag in an account with no clients.
struct BatchOwnerBar: View {
    let batch: Batch
    @Bindable var model: BatchModel

    var body: some View {
        if let owner = shownOwner {
            OwnerStrip(owner: owner, onChange: change)
                .sheet(isPresented: $model.isChoosingOwner) {
                    if let listingFor = model.listingFor {
                        ListingForPicker(model: listingFor, current: owner) { model.setOwner($0) }
                    }
                }
        }
    }

    private var shownOwner: ListingOwner? {
        guard let owner = batch.record.owner,
              OwnerTags.shows(owner, showsOwn: model.listingFor?.isShown == true) else { return nil }
        return owner
    }

    /// Opens the choice, while the bag's owner can still change.
    private var change: (@MainActor () -> Void)? {
        guard batch.canChangeOwner, model.listingFor != nil else { return nil }
        return { model.isChoosingOwner = true }
    }
}

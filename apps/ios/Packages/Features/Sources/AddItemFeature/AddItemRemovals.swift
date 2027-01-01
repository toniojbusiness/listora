import Core
import DesignSystem

/// What Add Item asks before a removal (``DesignSystem/RemovalConfirmation``).
enum AddItemRemovals {
    /// Deleting a draft: an item that was never saved to Inventory or listed.
    static var deleteDraft: RemovalConfirmation {
        RemovalConfirmation(
            id: "draft.delete.confirm",
            title: "Delete this draft?",
            message: "The draft and its photos are deleted from this \(ThisDevice.name) and from Listora for "
                + "good. A draft was never listed, so nothing changes on your shops.",
            confirm: "Delete draft",
            keep: "Keep the draft",
        )
    }

    /// Removing one photo from a draft.
    static var removePhoto: RemovalConfirmation {
        RemovalConfirmation(
            id: "photo.delete.confirm",
            title: "Remove this photo?",
            message: "The photo is deleted from this draft, on this \(ThisDevice.name) and in Listora, for good. "
                + "The draft and its other photos stay.",
            confirm: "Remove photo",
            keep: "Keep the photo",
        )
    }

    /// Deleting a batch of photos that are not all items yet.
    static let deleteBatch = RemovalConfirmation(
        id: "batch.delete.confirm",
        title: "Delete this batch?",
        message: "Its photos and the items you haven't saved are deleted for good. Items you already saved "
            + "stay in your inventory.",
        confirm: "Delete batch",
        keep: "Keep the batch",
    )

    /// Removing one photo from a batch while its items are checked.
    static let removeBatchPhoto = RemovalConfirmation(
        id: "batch.photo.remove.confirm",
        title: "Remove this photo?",
        message: "The photo is deleted from this batch for good. The batch's other photos stay.",
        confirm: "Remove photo",
        keep: "Keep the photo",
    )

    /// Closing the batch camera with photos taken. `photos` and `items` are worded with their
    /// counts ("3 photos", "2 items"); checking the items instead removes nothing.
    static func discardBatchPhotos(photos: String, items: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "batchCapture.discard",
            title: "Discard this batch's new photos?",
            message: "They're saved on this \(ThisDevice.name). Check them to create the items, or discard "
                + "them for good.",
            choices: [
                .init(id: "batchCapture.discard.check", title: "Check the \(items)", removes: false),
                .init(id: "batchCapture.discard.confirm", title: "Discard \(photos)"),
            ],
            keep: "Keep shooting",
        )
    }
}

import DesignSystem

/// What Pack check and the bins ask before a removal (``DesignSystem/RemovalConfirmation``).
enum PackRemovals {
    /// Deleting a bin.
    static func deleteBin(code: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "bin.delete.confirm",
            title: "Delete bin \(code)?",
            message: "Its items stay in your inventory, in no bin. The bin leaves Listora for good, and its "
                + "sticker no longer finds anything.",
            confirm: "Delete bin",
            keep: "Keep the bin",
        )
    }

    /// Taking back that an order was packed.
    static let unpack = RemovalConfirmation(
        id: "pack.unpack.confirm",
        title: "Unpack this order?",
        message: "The order counts as not packed again, and its package photo is deleted from Listora. "
            + "Nothing changes on your shops.",
        confirm: "Unpack this order",
        keep: "Keep it packed",
    )

    /// Removing the package photo kept with a packed order.
    static let removePhoto = RemovalConfirmation(
        id: "pack.removePhoto.confirm",
        title: "Remove the package photo?",
        message: "The photo kept with this order for a claim is deleted from Listora for good. The order "
            + "stays packed.",
        confirm: "Remove photo",
        keep: "Keep the photo",
    )
}

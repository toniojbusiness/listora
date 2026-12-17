import Core
import DesignSystem

/// What Settings asks before a removal (``DesignSystem/RemovalConfirmation``).
enum SettingsRemovals {
    /// Deleting the whole account.
    static let deleteAccount = RemovalConfirmation(
        id: "account.delete.confirm",
        title: "Delete your Listora account?",
        message: "Your items, photos, listing records, sales, and history are deleted from Listora for good, "
            + "and you are signed out. Your listings stay for sale on your shops: Listora ends none of them.",
        confirm: "Delete my account",
        keep: "Keep my account",
    )

    /// Removing the profile photo, which is kept on this device only.
    static var removeProfilePhoto: RemovalConfirmation {
        RemovalConfirmation(
            id: "profile.removePhoto.confirm",
            title: "Remove your photo?",
            message: "Your photo is deleted from this \(ThisDevice.name). Your name and your account stay as "
                + "they are.",
            confirm: "Remove photo",
            keep: "Keep the photo",
        )
    }
}

import DesignSystem

/// What the Backup screen asks before a removal (``DesignSystem/RemovalConfirmation``).
enum BackupRemovals {
    /// Deleting a backup file kept on this device.
    static func deleteBackup(fileName: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "backup.delete.confirm",
            title: "Delete this backup?",
            message: "\(fileName) is deleted from this device for good. Copies you saved elsewhere stay, and "
                + "nothing in Listora or on your shops changes.",
            confirm: "Delete backup",
            keep: "Keep the backup",
        )
    }
}

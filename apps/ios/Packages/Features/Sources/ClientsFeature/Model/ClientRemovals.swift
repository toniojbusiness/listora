import DesignSystem

/// What the client screens ask before a removal (``DesignSystem/RemovalConfirmation``).
enum ClientRemovals {
    /// Deleting a client, who has no items (`ClientEditorModel.deleteBlockedReason`).
    static func deleteClient(_ label: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "clients.editor.confirmDelete",
            title: "Delete \(label)?",
            message: "\(label) has no items, so no item changes. Their details and their pickups leave Listora "
                + "for good, and their number is never given to another client. Nothing changes on your shops.",
            confirm: "Delete client",
            keep: "Keep the client",
        )
    }

    /// Moving items whose codes go: an item that changes hands loses the code it had.
    static func moveTakingCodes(_ codes: [String], to destination: String) -> RemovalConfirmation {
        let one = codes.count == 1
        let which = one ? "the code \(codes[0])" : "\(codes.count) codes (\(codes.prefix(3).joined(separator: ", "))"
            + "\(codes.count > 3 ? ", and more" : ""))"
        return RemovalConfirmation(
            id: "clients.move.confirmCodes.\(codes.joined(separator: "."))",
            title: one ? "Take the code \(codes[0]) off this item?" : "Take \(codes.count) codes off these items?",
            message: "A code belongs to the client the item is with. Moving to \(destination) takes \(which) "
                + "away for good, with the pickup the item came in and the day it was given back. A listing "
                + "already on a shop keeps the code it was posted with. Nothing else changes on your shops.",
            choices: [.init(
                id: "clients.move.confirmCodes",
                title: one ? "Move and take the code off" : "Move and take the codes off",
            )],
            keep: one ? "Keep the code" : "Keep the codes",
        )
    }

    /// Removing a client's signed agreement.
    static let removeAgreement = RemovalConfirmation(
        id: "clientPage.agreement.confirmRemove",
        title: "Remove the signed agreement?",
        message: "Its pages are deleted from Listora for good. A backup you already made keeps its copy. "
            + "The client and their items stay as they are.",
        confirm: "Remove agreement",
        keep: "Keep the agreement",
    )
}

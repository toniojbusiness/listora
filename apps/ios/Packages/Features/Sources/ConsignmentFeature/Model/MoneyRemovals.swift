import DesignSystem

/// What the money screens ask before a removal (``DesignSystem/RemovalConfirmation``).
enum MoneyRemovals {
    /// Undoing a statement's payout.
    static let undoPayout = RemovalConfirmation(
        id: "statement.undo.confirm",
        title: "Undo this payout?",
        message: "The statement is open again and follows the sales as they are now. The day you paid and "
            + "your note leave Listora. Use this for a payout marked by mistake. Nothing is sent to your client.",
        confirm: "Undo payout",
        keep: "Keep it paid",
    )

    /// Deleting one purchase from the supplies log.
    static func deleteSupply(_ what: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "supplies.delete.confirm",
            title: "Delete this purchase?",
            message: "\(what) is taken out of the supplies log, your take-home, and Reports' expenses, for "
                + "good. Use this for one recorded by mistake.",
            confirm: "Delete purchase",
            keep: "Keep it",
        )
    }

    /// Clearing the payout the seller typed for a sale.
    static func clearSitePayout(shop: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "sitePayout.clear.confirm",
            title: "Go back to the estimate?",
            message: "The payout you typed for this sale leaves Listora, and the sale's fees are Listora's "
                + "estimate again. Nothing changes on \(shop).",
            confirm: "Go back to the estimate",
            keep: "Keep the payout",
        )
    }
}

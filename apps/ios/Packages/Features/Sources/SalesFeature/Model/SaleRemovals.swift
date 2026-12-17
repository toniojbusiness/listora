import DesignSystem
import ListoraAPI

/// What the sales screens ask before a removal (``DesignSystem/RemovalConfirmation``).
enum SaleRemovals {
    /// Canceling a sale, or recording its return: the two that take a sale back.
    static func takingBack(_ action: Components.Schemas.KnownSaleAction) -> RemovalConfirmation {
        let cancels = action == .cancel
        return RemovalConfirmation(
            id: "sale.confirm.\(action.rawValue)",
            title: cancels ? "Cancel this sale?" : "Record a return?",
            message: "\(cancels ? "The sale no longer counts" : "The sale counts as returned") in your sales and "
                + "your profit, and the item goes back to your inventory. Listora then asks whether to put it "
                + "back for sale, and puts nothing back until you choose. Listings that already ended stay "
                + "ended until then.",
            confirm: cancels ? "Cancel sale" : "Record return",
            keep: "Keep the sale",
        )
    }

    /// Saving a correction to a sale that is on a paid statement: the server's own sentence says
    /// by how much the client's share would differ from what was paid.
    static func correctingPaid(_ sentence: String) -> RemovalConfirmation {
        // The server ends its refusal with how a client asks again ("Nothing has changed yet.
        // To save the change anyway, type the word and send it again."). The question's box
        // says that itself, under its field, so the sentence stops before it.
        let question = sentence.components(separatedBy: " Nothing has changed yet.").first ?? sentence
        return RemovalConfirmation(
            id: "saleEdit.confirm",
            title: "Save the change to a paid sale?",
            message: question,
            confirm: "Save the change",
            keep: "Keep the sale as it is",
        )
    }

    /// Deleting one expense.
    static func deleteExpense(_ what: String) -> RemovalConfirmation {
        RemovalConfirmation(
            id: "expenses.delete.confirm",
            title: "Delete this expense?",
            message: "\(what) is taken out of your expenses and Reports for good. Use this for one recorded "
                + "by mistake.",
            confirm: "Delete expense",
            keep: "Keep it",
        )
    }
}

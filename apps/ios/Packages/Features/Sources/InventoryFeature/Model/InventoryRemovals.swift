import DesignSystem
import Foundation

/// What the item screens ask before a removal: each says what happens on the shop and in Listora,
/// and what does not. The seller types "remove" before any of them goes ahead
/// (``DesignSystem/RemovalConfirmation``).
enum InventoryRemovals {
    /// Ending one listing from its card. `listoraEndsIt` is false where the seller lists by hand:
    /// Listora then only adds a task.
    static func endListing(shop: String, listoraEndsIt: Bool) -> RemovalConfirmation {
        let whatHappens = listoraEndsIt
            ? "Listora ends this item's listing on \(shop), so buyers can no longer buy it there."
            : "You end this listing yourself in the \(shop) app: Listora adds a task with a link to it, and "
            + "changes nothing on \(shop) by itself."
        return RemovalConfirmation(
            id: "end.\(shop)",
            title: "End the \(shop) listing?",
            message: "\(whatHappens) The item stays in Listora, and its listings on your other shops are not "
                + "touched. You can put it back for sale later.",
            choices: endChoices(prefix: "end"),
            keep: "Keep it for sale",
        )
    }

    /// Ending the item's listing on every shop where it is for sale, at once.
    static func endAll(shops: [String]) -> RemovalConfirmation {
        let names = ListFormatter.localizedString(byJoining: shops)
        return RemovalConfirmation(
            id: "endAll.\(shops.joined(separator: "."))",
            title: "End the listings on \(names)?",
            message: "Listora ends this item's listing on \(names), so buyers can no longer buy it there. "
                + "The item stays in Listora. You can put it back for sale later.",
            choices: endChoices(prefix: "endAll"),
            keep: "Keep them for sale",
        )
    }

    /// Ending every listing of the items chosen in Inventory.
    static func endListings(ofItems count: Int) -> RemovalConfirmation {
        let these = count == 1 ? "this item" : "these \(count) items"
        return RemovalConfirmation(
            id: "bulk.end.\(count)",
            title: count == 1 ? "End this item's listings?" : "End the listings of these \(count) items?",
            message: "Listora ends every listing of \(these) that is for sale, on every shop, so buyers can no "
                + "longer buy \(count == 1 ? "it" : "them"). Where you list by hand, Listora adds a task for you "
                + "and ends nothing itself. The \(count == 1 ? "item stays" : "items stay") in Listora.",
            choices: [.init(id: "bulk.end.confirm", title: "End the listings")],
            keep: count == 1 ? "Keep it for sale" : "Keep them for sale",
        )
    }

    /// Deleting the items chosen in Inventory. `listed` of them may still be for sale on a shop:
    /// the seller then chooses what happens to those listings.
    static func delete(items count: Int, listed: Int) -> RemovalConfirmation {
        let one = count == 1
        let title = one ? "Delete this item from Listora?" : "Delete these \(count) items from Listora?"
        let forGood = "\(one ? "Its" : "Their") photos and details leave Listora for good. This can't be undone."
        guard listed > 0 else {
            return RemovalConfirmation(
                id: "bulk.delete.\(count)",
                title: title,
                message: "\(forGood) Nothing changes on your shops.",
                choices: [.init(id: "bulk.delete.confirm", title: "Delete from Listora")],
                keep: one ? "Keep it" : "Keep them",
            )
        }
        let which = one ? "It is" : listed == 1 ? "1 of them is" : "\(listed) of them are"
        return RemovalConfirmation(
            id: "bulk.delete.\(count).\(listed)",
            title: title,
            message: "\(which) still for sale on a shop. Listora can end those listings first and then delete, "
                + "or delete from Listora only: the listings then stay for sale, and Listora no longer follows "
                + "them. \(forGood)",
            choices: [
                .init(id: "bulk.delete.endFirst", title: "End the listings, then delete"),
                .init(id: "bulk.delete.leaveListings", title: "Delete from Listora only"),
            ],
            keep: one ? "Keep it" : "Keep them",
        )
    }

    /// Deleting a price drop rule.
    static let deletePriceDropRule = RemovalConfirmation(
        id: "priceDropRule.delete.confirm",
        title: "Delete this price drop rule?",
        message: "Its planned price drops stop. A price drop Listora already sent to a shop still finishes. "
            + "Your items and their listings stay as they are.",
        confirm: "Delete rule",
        keep: "Keep the rule",
    )

    /// The reason a choice of an end confirmation stands for.
    static func endReason(of choice: RemovalConfirmation.Choice) -> EndReason? {
        EndReason.allCases.first { choice.id.hasSuffix(".\($0.rawValue)") }
    }

    private static func endChoices(prefix: String) -> [RemovalConfirmation.Choice] {
        EndReason.allCases.map { .init(id: "\(prefix).\($0.rawValue)", title: $0.title) }
    }
}

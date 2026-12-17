import DesignSystem

/// What the pickup screens ask before a removal (``DesignSystem/RemovalConfirmation``).
enum PickupRemovals {
    /// An item on its way out, and whether it is being given back or only its listings ended.
    struct Ask: Equatable {
        let item: PickupItemContent
        let action: PickupItemAction
    }

    static func confirmation(for ask: Ask) -> RemovalConfirmation {
        let name = ask.item.code ?? ask.item.name
        switch ask.action {
        case .giveBack:
            return RemovalConfirmation(
                id: "pickups.return.\(ask.item.id)",
                title: "Give \(name) back?",
                message: "Listora records today as the day it went back to its client, and ends its listings on "
                    + "your shops, so buyers can no longer buy it. The item, its photos, and its history stay in "
                    + "Listora.",
                choices: [.init(id: "pickups.confirmReturn", title: "Give back and end its listings")],
                keep: "Not yet",
            )
        case .takeDown:
            return RemovalConfirmation(
                id: "pickups.takeDown.\(ask.item.id)",
                title: "End the listings of \(name)?",
                message: "You already gave this item back, but a buyer can still buy it. Listora tries again to "
                    + "end its listings on your shops. Nothing else about the item changes.",
                choices: [.init(id: "pickups.confirmTakeDown", title: "End its listings")],
                keep: "Not now",
            )
        }
    }

    /// Deleting a pickup nothing came in.
    static let deletePickup = RemovalConfirmation(
        id: "pickups.detail.confirmDelete",
        title: "Delete this pickup?",
        message: "Nothing came in it, so no item changes. The pickup leaves Listora for good.",
        confirm: "Delete pickup",
        keep: "Keep the pickup",
    )
}

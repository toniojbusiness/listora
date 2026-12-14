import InventoryFeature
import SwiftUI

extension AppDependencies {
    /// A client's items on their page: the `inventory` section, drawn by the Inventory feature
    /// from `context.inventory`: the scope's items as a photo wall or a plain list, and "Post all
    /// of Client 1's ready items to...", which opens Inventory's own List all for that client and
    /// one marketplace. Every scope has items, so the section answers every scope; the Clients
    /// page shows it for a client and for My own, and lines Everyone and To sort up itself.
    static func installClientInventory(into business: inout BusinessFeatures, _ context: BusinessContext) {
        let inventory = context.inventory
        business.clientPage.register(.inventory) { scope in
            AnyView(inventory.clientSection(for: scope))
        }
    }
}

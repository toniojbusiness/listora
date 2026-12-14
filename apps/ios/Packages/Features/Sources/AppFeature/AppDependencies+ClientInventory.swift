import InventoryFeature

extension AppDependencies {
    /// A client's items on their page: the `inventory` section, drawn by the Inventory feature
    /// from `context.inventory` (`business.clientPage.register(.inventory) { scope in ... }`): the
    /// scope's items as a photo wall or a plain list, and "Post all of Client 1's ready items
    /// to...", which opens Inventory's own List all for that client and one marketplace.
    ///
    /// Nothing is wired until Inventory can show one client's items.
    static func installClientInventory(into _: inout BusinessFeatures, _: BusinessContext) {}
}

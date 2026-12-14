import ConsignmentFeature

extension AppDependencies {
    /// Consignment money: the `money` section of a client's page
    /// (`business.clientPage.register(.money) { scope in ... }`, nil for the seller's own items,
    /// which have no split) and the Money screen of Settings > Business: statements, payday, the
    /// supplies log, and take-home (`business.screens.register(.money, ...)`).
    ///
    /// Nothing is wired until the money screens are built.
    static func installConsignment(into _: inout BusinessFeatures, _: BusinessContext) {}
}

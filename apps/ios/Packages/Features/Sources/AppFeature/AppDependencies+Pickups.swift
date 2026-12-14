import PickupsFeature

extension AppDependencies {
    /// Pickups and the 90-day clock: the `pickups` section of a client's page
    /// (`business.clientPage.register(.pickups) { scope in ... }`, nil for a scope with no clock,
    /// such as the seller's own items) and the Pickups screen of Settings > Business
    /// (`business.screens.register(.pickups, ...)`).
    ///
    /// Nothing is wired until the Pickups screens are built.
    static func installPickups(into _: inout BusinessFeatures, _: BusinessContext) {}
}

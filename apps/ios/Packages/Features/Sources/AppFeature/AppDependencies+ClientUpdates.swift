import ClientUpdatesFeature

extension AppDependencies {
    /// Client updates: the `updates` section of a client's page
    /// (`business.clientPage.register(.updates) { scope in ... }`, nil unless the scope is one
    /// client) and the Client updates screen of Settings > Business, with who is due one
    /// (`business.screens.register(.clientUpdates, ...)`).
    ///
    /// Nothing is wired until the update screens are built.
    static func installClientUpdates(into _: inout BusinessFeatures, _: BusinessContext) {}
}

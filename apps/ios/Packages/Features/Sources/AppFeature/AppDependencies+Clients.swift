import ClientsFeature

extension AppDependencies {
    /// Clients (docs/features/clients.md): the sidebar's clients and each client's page
    /// (`business.clients`), the Clients screen of Settings > Business
    /// (`business.screens.register(.clients, ...)`), loading the clients when the app opens
    /// (`business.refreshers`), and forgetting them at sign-out (`business.signOutHandlers`). The
    /// page is the Clients feature's own; it asks `business.clientPage` for the sections the other
    /// features draw.
    ///
    /// Nothing is wired until the Clients screens are built: the sidebar has no Clients rows and
    /// Settings no Clients row.
    static func installClients(into _: inout BusinessFeatures, _: BusinessContext) {}
}

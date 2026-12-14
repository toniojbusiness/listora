import ClientsFeature
import SettingsFeature
import SwiftUI

extension AppDependencies {
    /// Clients (docs/features/clients.md): the sidebar's clients and each client's page
    /// (`business.clients`), the Clients screen of Settings > Business
    /// (`business.screens.register(.clients, ...)`), loading the clients when the app opens
    /// (`business.refreshers`), and forgetting them at sign-out (`business.signOutHandlers`). The
    /// page is the Clients feature's own; it asks `business.clientPage` for the sections the other
    /// features draw, and opens an item's own screen through Inventory's.
    ///
    /// The debug sample (`LISTORA_SAMPLE_BUSINESS`) draws its invented clients with no server, so
    /// the real clients stand aside for it.
    static func installClients(into business: inout BusinessFeatures, _ context: BusinessContext) {
        guard !context.launchOptions.showsSampleBusiness else { return }
        let accessTokens = context.accessTokens
        let inventory = context.inventory
        let clients = ClientsEnvironment(
            service: APIClientsService(client: context.apiClient.client),
            sections: business.clientPage,
            isSignedIn: { accessTokens.grant != nil },
            onSignIn: context.showSignIn,
        )
        clients.itemScreen = { itemID in AnyView(inventory.itemDetail(itemID: itemID)) }
        business.clients = ClientsShell(
            entries: { clients.directory.entries },
            page: { scope in AnyView(clients.page(for: scope)) },
        )
        business.screens.register(.clients, BusinessScreen(
            summary: { clients.summary.map { SettingsSummary($0.text, needsAttention: $0.needsAttention) } },
            screen: { AnyView(clients.settingsScreen()) },
        ))
        business.refreshers.append { await clients.directory.refresh() }
        business.signOutHandlers.append { clients.directory.signedOut() }
    }
}

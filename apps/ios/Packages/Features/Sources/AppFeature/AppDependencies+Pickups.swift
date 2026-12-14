import InventoryFeature
import PickupsFeature
import SettingsFeature
import SwiftUI

extension AppDependencies {
    /// Pickups and the 90-day clock (docs/features/pickups.md): the `pickups` section of a
    /// client's page (nil for a scope with no clock, such as the seller's own items), the
    /// Pickups screen of Settings > Business with what is due back as its line, the screen a
    /// Today card about a pickup opens, each client item's days left on Inventory's photo cards,
    /// the refresh of both when the app opens, and forgetting them at sign-out. Rows open
    /// Inventory's item screen.
    ///
    /// The debug sample (`LISTORA_SAMPLE_BUSINESS`) draws its invented clients with no server, so
    /// the real pickups stand aside for it, as the real clients do.
    static func installPickups(into business: inout BusinessFeatures, _ context: BusinessContext) {
        guard !context.launchOptions.showsSampleBusiness else { return }
        let inventory = context.inventory
        let pickups = PickupsEnvironment(
            apiClient: context.apiClient,
            accessTokens: context.accessTokens,
            itemDestination: { itemID in AnyView(inventory.itemDetail(itemID: itemID)) },
            onSignIn: context.showSignIn,
        )
        business.clientPage.register(.pickups) { scope in pickups.section(for: scope) }
        business.screens.register(.pickups, BusinessScreen(
            summary: { pickups.settingsLine.map { SettingsSummary($0.text, needsAttention: $0.needsAttention) } },
            screen: { AnyView(pickups.screen()) },
        ))
        context.today.pickupsDestination = { clientID in AnyView(pickups.screen(clientID: clientID)) }
        // Inventory's photo cards show each client item's days left, in the clock's own words.
        inventory.cardTags = { item in
            pickups.daysLeft(pickupID: item.pickupID, isReturned: item.returnedOn != nil, isSold: item.isSold)
                .map { [ItemCardTag(
                    $0.text,
                    systemImage: $0.systemImage,
                    emphasis: $0.needsAttention ? .attention : .plain,
                )] }
                ?? []
        }
        business.refreshers.append { await pickups.refresh() }
        business.signOutHandlers.append { pickups.signedOut() }
    }
}

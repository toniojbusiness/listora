import ClientUpdatesFeature
import Foundation
import SettingsFeature
import SwiftUI

extension AppDependencies {
    /// Client updates (docs/features/client-updates.md): the `updates` section of a client's page
    /// (whether a client is due an update and the way to its words; who is due, for "Everyone";
    /// nothing for the seller's own items), the Client updates screen of Settings > Business
    /// with who is due, reading who is due when the app opens, and forgetting it at sign-out.
    /// The app only opens the written message in Messages or Mail; the seller sends it.
    ///
    /// The debug sample (`LISTORA_SAMPLE_BUSINESS`) draws invented clients with no server, so
    /// the real updates stand aside for it.
    static func installClientUpdates(into business: inout BusinessFeatures, _ context: BusinessContext) {
        guard !context.launchOptions.showsSampleBusiness else { return }
        let updates = ClientUpdatesEnvironment(
            apiClient: context.apiClient,
            accessTokens: context.accessTokens,
            device: updateDevice(),
            onSignIn: context.showSignIn,
        )
        business.clientPage.register(.updates) { scope in updates.clientSection(for: scope) }
        business.screens.register(.clientUpdates, BusinessScreen(
            summary: {
                updates.summary.map { SettingsSummary($0.text, needsAttention: $0.needsAttention) }
            },
            screen: { AnyView(updates.updatesScreen()) },
        ))
        business.refreshers.append { await updates.refresh() }
        business.signOutHandlers.append { updates.signedOut() }
    }

    /// Messages, Mail, and the pasteboard. In a debug build, `LISTORA_SCRIPTED_COMPOSE=1` puts a
    /// stand-in in their place for the UI tests: the simulator has neither Messages nor a mail
    /// account, so a test could never reach the written message otherwise.
    private static func updateDevice() -> any UpdateDevice {
        #if DEBUG
            if ProcessInfo.processInfo.environment["LISTORA_SCRIPTED_COMPOSE"] == "1" {
                return ScriptedUpdateDevice()
            }
        #endif
        return SystemUpdateDevice()
    }
}

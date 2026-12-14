import BackupFeature
import Core
import Foundation
import SettingsFeature
import SwiftUI

extension AppDependencies {
    /// Backup (docs/features/backups.md): the Backup screen of Settings > Business
    /// (`business.screens.register(.backup, ...)`), this week's full backup made when the app
    /// opens or comes back (`business.refreshers`), and the screen's state forgotten at sign-out
    /// (`business.signOutHandlers`). A person's backups and the weekly backup's password are
    /// kept under a hash of who they are, so the next person to sign in on this device sees none
    /// of them.
    ///
    /// The debug sample (`LISTORA_SAMPLE_BUSINESS`) has no server to back up from, so the real
    /// screen stands aside for it.
    static func installBackup(into business: inout BusinessFeatures, _ context: BusinessContext) {
        guard !context.launchOptions.showsSampleBusiness else { return }
        let accessTokens = context.accessTokens
        let backup = BackupEnvironment(
            client: context.apiClient.client,
            account: {
                // The token's own identity; a dev session's token has none, so its email stands in.
                accessTokens.grant.map { BackupAccount.key(forIdentity: $0.identity ?? $0.email) }
            },
            keychainGroup: appKeychainGroup,
            onSignIn: context.showSignIn,
        )
        if context.launchOptions.resetLocalData {
            backup.resetLocalData()
        }
        business.screens.register(.backup, BusinessScreen(
            summary: { backup.summary.map { SettingsSummary($0.text, needsAttention: $0.needsAttention) } },
            screen: { AnyView(backup.settingsScreen()) },
        ))
        business.refreshers.append { await backup.refresh() }
        business.signOutHandlers.append { backup.signedOut() }
    }

    /// The app's own Keychain group (`PHONE_KEYCHAIN_GROUP`), never the one shared with the Share
    /// Extension; nil where the build has none, and the app's default group is its own.
    private static var appKeychainGroup: String? {
        let group = Bundle.main.object(forInfoDictionaryKey: AppConfiguration.InfoKey.phoneKeychainGroup) as? String
        return group.flatMap { $0.isEmpty ? nil : $0 }
    }
}

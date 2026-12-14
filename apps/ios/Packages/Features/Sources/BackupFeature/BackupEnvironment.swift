import APIClient
import Foundation
import ListoraAPI
import SwiftUI

/// What the Backup row of Settings > Business says under its title.
public struct BackupSummary: Equatable, Sendable {
    public let text: String
    /// True while the weekly backup is on and has fallen behind.
    public let needsAttention: Bool
}

/// Everything the Backup screen needs, built once at launch by `AppDependencies`
/// (docs/features/backups.md).
@MainActor
public final class BackupEnvironment {
    let model: BackupModel
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// This week's backup being made after a refresh, if one is; the tests wait for it.
    private(set) var weeklyRun: Task<Void, Never>?

    /// - Parameters:
    ///   - client: The generated API client.
    ///   - account: The signed-in person's key (``BackupAccount/key(forIdentity:)``), nil signed out.
    ///   - keychainGroup: The app's own Keychain group, where the weekly backup's password is kept.
    public convenience init(
        client: ListoraAPI.Client,
        account: @escaping @MainActor () -> String?,
        keychainGroup: String?,
        onSignIn: @escaping @MainActor () -> Void,
    ) {
        let service = APIBackupService(client: client)
        let working = URL.cachesDirectory.appending(path: "Backups", directoryHint: .isDirectory)
        self.init(
            dependencies: BackupDependencies(
                account: account,
                passwords: KeychainBackupPasswordStore(accessGroup: keychainGroup),
                makeBuilder: { staging in
                    BackupBuilder(service: service, photos: URLSessionPhotoSource(), stagingDirectory: staging)
                },
                libraryDirectory: { BackupLibrary.directory(forAccount: $0) },
                stagingDirectory: { working.appending(path: "Staging/\($0)", directoryHint: .isDirectory) },
                smallDirectory: working.appending(path: "Small", directoryHint: .isDirectory),
                smallStagingDirectory: working.appending(path: "SmallStaging", directoryHint: .isDirectory),
                localDirectories: [working, BackupLibrary.root],
            ),
            onSignIn: onSignIn,
        )
    }

    init(dependencies: BackupDependencies, onSignIn: @escaping @MainActor () -> Void) {
        model = BackupModel(dependencies: dependencies)
        self.onSignIn = onSignIn
    }

    /// Settings > Business > Backup.
    public func settingsScreen() -> some View {
        BackupScreen(environment: self)
    }

    /// The line under Settings > Business > Backup; nil until the device's copies were read.
    public var summary: BackupSummary? {
        model.summary.map { BackupSummary(text: $0.text, needsAttention: $0.needsAttention) }
    }

    /// The app opened or came back: the copies on the device are read, and this week's backup
    /// is made if one is due. The backup is made on its own, since it can take minutes and the
    /// other features' refreshes wait for this one to return.
    public func refresh() async {
        model.load()
        guard weeklyRun == nil else { return }
        weeklyRun = Task { [weak self] in
            await self?.model.runWeeklyIfDue()
            self?.weeklyRun = nil
        }
    }

    public func signedOut() {
        model.signedOut()
    }

    /// Starts with nothing kept on the device, as the UI tests' launches ask.
    public func resetLocalData() {
        model.resetLocalData()
    }
}

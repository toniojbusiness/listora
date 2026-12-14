import APIClient
import Core
import Foundation
import SwiftUI

/// What the Client updates row of Settings > Business says under its title.
public struct ClientUpdatesSummary: Equatable, Sendable {
    public let text: String
    /// True while a client is due an update.
    public let needsAttention: Bool
}

/// Everything the client updates screens need, built once at launch by `AppDependencies`: the
/// `updates` section of a client's page, the Client updates screen of Settings > Business, and
/// who is due.
@MainActor
public final class ClientUpdatesEnvironment {
    let service: any ClientUpdatesService
    let device: any UpdateDevice
    let timeZone: @MainActor () -> String
    /// Whether a session exists; signed out, no screen calls the API.
    let isSignedIn: @MainActor () -> Bool
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// Every client's update in short, for the Settings row, the list, and the "Everyone" page.
    public let overview: ClientUpdatesModel

    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        device: any UpdateDevice = SystemUpdateDevice(),
        onSignIn: @escaping @MainActor () -> Void = {},
    ) {
        self.init(
            service: APIClientUpdatesService(client: apiClient.client),
            device: device,
            isSignedIn: { accessTokens.grant != nil },
            onSignIn: onSignIn,
        )
    }

    public init(
        service: any ClientUpdatesService,
        device: any UpdateDevice,
        timeZone: @escaping @MainActor () -> String = { TimeZone.autoupdatingCurrent.identifier },
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        onSignIn: @escaping @MainActor () -> Void = {},
    ) {
        self.service = service
        self.device = device
        self.timeZone = timeZone
        self.isSignedIn = isSignedIn
        self.onSignIn = onSignIn
        overview = ClientUpdatesModel(service: service, timeZone: timeZone, isSignedIn: isSignedIn)
    }

    /// Settings > Business > Client updates: every client, the ones due an update first.
    public func updatesScreen() -> some View {
        ClientUpdatesListView(environment: self)
    }

    /// The `updates` section of a client's page: whether they are due one and the way to it, or
    /// for "Everyone" who is due. Nil for the seller's own and unsorted items, which have no
    /// client to write to.
    public func clientSection(for scope: ClientScope) -> AnyView? {
        switch scope {
        case let .client(client): AnyView(ClientUpdateSection(environment: self, client: client))
        case .everyone: AnyView(EveryoneUpdatesSection(environment: self))
        case .own, .unsorted: nil
        }
    }

    /// The Settings row's line; nil until the list is read, or with no client to write to.
    public var summary: ClientUpdatesSummary? {
        guard let list = overview.list, !list.clients.isEmpty else { return nil }
        switch list.dueCount {
        case 0: return ClientUpdatesSummary(text: "No update is due", needsAttention: false)
        case 1: return ClientUpdatesSummary(text: "1 client is due an update", needsAttention: true)
        default:
            return ClientUpdatesSummary(text: "\(list.dueCount) clients are due an update", needsAttention: true)
        }
    }

    /// Reads who is due again: when the app opens or comes back, and after an update is sent.
    public func refresh() async {
        await overview.load()
    }

    /// Forgets what was read, so the next person to sign in sees none of it.
    public func signedOut() {
        overview.forget()
    }

    func makeUpdateModel(client: ClientReference) -> ClientUpdateModel {
        ClientUpdateModel(
            client: client,
            service: service,
            device: device,
            timeZone: timeZone,
            isSignedIn: isSignedIn,
            onChanged: { [overview] in Task { await overview.load() } },
        )
    }
}

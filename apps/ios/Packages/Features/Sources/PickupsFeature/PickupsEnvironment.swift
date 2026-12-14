import APIClient
import Core
import Foundation
import SwiftUI

/// An item's days left on its pickup's clock, for another feature's card of the item.
public struct ItemDaysLeft: Equatable, Sendable {
    /// The server's words: "62 days left", "Goes back today".
    public let text: String
    public let systemImage: String
    /// True from the heads-up on, when the item needs the seller soon.
    public let needsAttention: Bool
}

/// Everything the pickups screens need, built once at launch by `AppDependencies`. The item
/// screen a row opens belongs to another feature, so the app passes it in.
@MainActor
public final class PickupsEnvironment {
    let service: any PickupsService
    /// Whether a session exists; signed out, the screens never call the API.
    let isSignedIn: @MainActor () -> Bool
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// The item screen, pushed on the navigation stack the pickups are shown in.
    let itemDestination: @MainActor (String) -> AnyView
    /// The line under Pickups in Settings > Business.
    let summary: PickupsSummary

    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        itemDestination: @escaping @MainActor (String) -> AnyView,
        onSignIn: @escaping @MainActor () -> Void = {},
    ) {
        self.init(
            service: APIPickupsService(client: apiClient.client),
            isSignedIn: { accessTokens.grant != nil },
            onSignIn: onSignIn,
            itemDestination: itemDestination,
        )
    }

    init(
        service: any PickupsService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        onSignIn: @escaping @MainActor () -> Void = {},
        itemDestination: @escaping @MainActor (String) -> AnyView = { _ in AnyView(EmptyView()) },
    ) {
        self.service = service
        self.isSignedIn = isSignedIn
        self.onSignIn = onSignIn
        self.itemDestination = itemDestination
        summary = PickupsSummary(service: service, isSignedIn: isSignedIn)
    }

    func makeClockModel(clientID: String?) -> PickupClockModel {
        PickupClockModel(clientID: clientID, service: service, summary: summary, isSignedIn: isSignedIn)
    }

    func makeDetailModel(pickupID: String, clientID: String) -> PickupDetailModel {
        PickupDetailModel(pickupID: pickupID, clientID: clientID, service: service, summary: summary)
    }

    /// The `pickups` section of a client's page: one client's pickups, or every client's on the
    /// Everyone page. Nil for the seller's own items and the ones not sorted yet, which have no
    /// clock.
    public func section(for scope: ClientScope) -> AnyView? {
        switch scope {
        case let .client(client):
            AnyView(PickupsSection(environment: self, clientID: client.id).id(scope.key))
        case .everyone:
            AnyView(PickupsSection(environment: self, clientID: nil).id(scope.key))
        case .own, .unsorted:
            nil
        }
    }

    /// The pickups as a pushed screen: every client's (Settings > Business), or one client's (a
    /// Today card about their pickup).
    public func screen(clientID: String? = nil) -> some View {
        PickupsScreen(environment: self, clientID: clientID)
    }

    /// The line under Pickups in Settings > Business, once there is something to say: "3 items to
    /// give back".
    public var settingsLine: (text: String, needsAttention: Bool)? {
        summary.text.map { ($0, summary.needsAttention) }
    }

    /// The days left of an item that came in a pickup, in the server's words, for another
    /// feature's card of the item ("62 days left"); `needsAttention` from the heads-up on. Nil
    /// for an item off the clock (sold, given back, or in no pickup) and until the clock was
    /// read. Read while a view is drawn, the view follows the clock as it is read again.
    public func daysLeft(pickupID: String?, isReturned: Bool, isSold: Bool) -> ItemDaysLeft? {
        summary.cardTag(pickupID: pickupID, isReturned: isReturned, isSold: isSold).map { tag in
            ItemDaysLeft(text: tag.label, systemImage: tag.systemImage, needsAttention: tag.style != .plain)
        }
    }

    /// Reads the clock for the Settings row and the items' days left, when the app opens or
    /// comes back signed in.
    public func refresh() async {
        await summary.refresh()
    }

    /// Forgets what the Settings row said, when the session ends.
    public func signedOut() {
        summary.clear()
    }
}

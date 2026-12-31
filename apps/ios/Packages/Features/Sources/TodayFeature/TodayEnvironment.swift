import APIClient
import Core
import Foundation
import SwiftUI

/// Everything the Today screen needs, built once at launch by `AppDependencies`. The screens a
/// card opens (item, sale, marketplaces) belong to other features, so the app passes them in.
@MainActor
public final class TodayEnvironment {
    let service: any TodayService
    /// Whether a session exists; signed out, the screen never calls the API.
    let isSignedIn: @MainActor () -> Bool
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// The item screen, pushed on Today's navigation stack.
    let itemDestination: @MainActor (String) -> AnyView
    /// A sale's screen, pushed on Today's navigation stack.
    let saleDestination: @MainActor (String) -> AnyView
    /// The marketplace connections screen, pushed on Today's navigation stack.
    let marketplacesDestination: @MainActor () -> AnyView
    /// A client's pickups and their Give back list, pushed on Today's navigation stack by the
    /// cards about a pickup (docs/features/pickups.md). Until the app sets it, those cards have
    /// no button.
    public var pickupsDestination: (@MainActor (_ clientID: String) -> AnyView)?
    /// A task's own screen, shown over Today by an issue that waits for the seller: the item, the
    /// task, and what runs once it is done. Until the app sets it, the issue opens the item.
    public var taskDestination: (@MainActor (_ itemID: String, _ taskID: String, @escaping @MainActor () -> Void)
        -> AnyView)?
    /// Syncs the linked marketplaces on a pull to refresh (docs/features/sync.md).
    public weak var sync: (any MarketplaceSync)?
    /// The header's Sync now button.
    public var syncButton: (@MainActor () -> AnyView)?
    /// The header's Scan a sticker button (docs/features/pack-check.md): the camera reads an
    /// item's or a bin's sticker and opens it.
    public var scanButton: (@MainActor () -> AnyView)?

    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        itemDestination: @escaping @MainActor (String) -> AnyView,
        saleDestination: @escaping @MainActor (String) -> AnyView,
        marketplacesDestination: @escaping @MainActor () -> AnyView,
        onSignIn: @escaping @MainActor () -> Void = {},
        phoneWork: (any PhoneWorkTrigger)? = nil,
    ) {
        self.init(
            service: APITodayService(client: apiClient.client) { [weak phoneWork] in
                phoneWork?.runPhoneWork(.userAction)
            },
            isSignedIn: { accessTokens.grant != nil },
            onSignIn: onSignIn,
            itemDestination: itemDestination,
            saleDestination: saleDestination,
            marketplacesDestination: marketplacesDestination,
        )
    }

    init(
        service: any TodayService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        onSignIn: @escaping @MainActor () -> Void = {},
        itemDestination: @escaping @MainActor (String) -> AnyView = { _ in AnyView(EmptyView()) },
        saleDestination: @escaping @MainActor (String) -> AnyView = { _ in AnyView(EmptyView()) },
        marketplacesDestination: @escaping @MainActor () -> AnyView = { AnyView(EmptyView()) },
    ) {
        self.service = service
        self.isSignedIn = isSignedIn
        self.onSignIn = onSignIn
        self.itemDestination = itemDestination
        self.saleDestination = saleDestination
        self.marketplacesDestination = marketplacesDestination
    }

    func makeModel() -> TodayModel {
        TodayModel(
            service: service,
            isSignedIn: isSignedIn,
            opensPickups: { [weak self] in self?.pickupsDestination != nil },
        )
    }

    func makeSettingsModel() -> SummarySettingsModel {
        SummarySettingsModel(service: service)
    }

    /// The morning summary setting as a pushed screen, for Settings > Notifications.
    public func morningSummaryScreen() -> some View {
        MorningSummaryScreen(environment: self)
    }
}

/// Holds the setting's model for as long as the pushed screen shows.
private struct MorningSummaryScreen: View {
    @State private var model: SummarySettingsModel

    init(environment: TodayEnvironment) {
        _model = State(initialValue: environment.makeSettingsModel())
    }

    var body: some View {
        SummarySettingsView(model: model, isPushed: true)
    }
}

import APIClient
import Core
import Foundation
import InventoryFeature
import SalesFeature
import SettingsFeature
import SwiftUI
import TodayFeature

/// What the Clients feature gives the app's shell: the rows under Clients in a wide window's
/// sidebar, and the page each opens. (Its screen in Settings > Business, the way to the clients
/// in a narrow window, is registered like every feature's, in ``BusinessFeatures/screens``.)
@MainActor
public struct ClientsShell {
    /// The sidebar's rows, top to bottom: Everyone, each client by number, My own, and To sort
    /// while anything waits there. Read each time the sidebar is drawn, so reading an observable
    /// model here keeps the rows in step with it.
    public var entries: @MainActor () -> [ClientScope]
    /// The page of one row, beside the sidebar.
    public var page: @MainActor (ClientScope) -> AnyView

    public init(
        entries: @escaping @MainActor () -> [ClientScope],
        page: @escaping @MainActor (ClientScope) -> AnyView,
    ) {
        self.entries = entries
        self.page = page
    }
}

/// The consignment side of the app (clients, pickups, money, backup, client updates), as the
/// shell and Settings see it. Each feature is wired in its own `AppDependencies+<Feature>.swift`,
/// which fills in its part here; a part nobody filled in shows nothing.
@MainActor
public struct BusinessFeatures {
    /// The sidebar's clients and their pages; nil until the Clients feature is wired.
    public var clients: ClientsShell?
    /// The sections of a client's page, by the feature that draws each (Core).
    public let clientPage: ClientPageSections
    /// Settings > Business: one screen per feature.
    public var screens = BusinessScreens()
    /// What the features load when the app opens or comes back, signed in (the sidebar's clients,
    /// a row's summary).
    public var refreshers: [@MainActor () async -> Void] = []
    /// What the features forget when the session ends, so the next person sees none of it.
    public var signOutHandlers: [@MainActor () -> Void] = []

    init(clientPage: ClientPageSections = ClientPageSections()) {
        self.clientPage = clientPage
    }

    /// Runs every feature's refresh, one after another.
    public func refresh() async {
        for refresher in refreshers {
            await refresher()
        }
    }

    public func signedOut() {
        for handler in signOutHandlers {
            handler()
        }
    }
}

/// What a consignment feature is built from: the session, and the features whose screens it
/// opens or adds to.
@MainActor
struct BusinessContext {
    let apiClient: APIClient
    let accessTokens: AccessTokenStore
    /// Opens the sign-in from a screen that finds itself signed out.
    let showSignIn: @MainActor () -> Void
    let inventory: InventoryEnvironment
    let sales: SalesEnvironment
    /// Today, whose cards about a pickup open the Pickups screen.
    let today: TodayEnvironment
    let defaults: UserDefaults
    let launchOptions: DebugLaunchOptions
}

extension AppDependencies {
    /// The consignment features, each wired by its own file, in the order a client's page and
    /// Settings > Business show them.
    static func makeBusiness(
        _ session: (apiClient: APIClient, accessTokens: AccessTokenStore),
        _ showSignIn: @escaping @MainActor () -> Void,
        _ screens: (inventory: InventoryEnvironment, sales: SalesEnvironment),
        _ today: TodayEnvironment,
        _ local: (defaults: UserDefaults, launchOptions: DebugLaunchOptions),
    ) -> BusinessFeatures {
        let context = BusinessContext(
            apiClient: session.apiClient, accessTokens: session.accessTokens, showSignIn: showSignIn,
            inventory: screens.inventory, sales: screens.sales, today: today,
            defaults: local.defaults, launchOptions: local.launchOptions,
        )
        var business = BusinessFeatures()
        installClients(into: &business, context)
        installClientInventory(into: &business, context)
        installPickups(into: &business, context)
        installConsignment(into: &business, context)
        installBackup(into: &business, context)
        installClientUpdates(into: &business, context)
        #if DEBUG
            if context.launchOptions.showsSampleBusiness {
                SampleBusiness.install(into: &business)
            }
        #endif
        return business
    }
}

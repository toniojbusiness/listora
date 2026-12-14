import APIClient
import Core
import Foundation
import ListoraAPI
import SwiftUI

/// What the clients screens show in the Clients row of Settings > Business.
public struct ClientsSummary: Equatable, Sendable {
    public let text: String
    /// True while items wait to be sorted.
    public let needsAttention: Bool
}

/// Everything the clients screens need, built once at launch by `AppDependencies`: the clients
/// themselves, the calls, and the sections other features draw on a client's page.
@MainActor
public final class ClientsEnvironment {
    public let directory: ClientDirectoryModel
    let service: any ClientsService
    /// The sections of a client's page, by the feature that draws each.
    let sections: ClientPageSections
    /// Whether a session exists; signed out, the screens never call the API.
    let isSignedIn: @MainActor () -> Bool
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// An item's own screen (the Inventory feature's); without it, an item here only shows whose
    /// it is and its code.
    public var itemScreen: (@MainActor (_ itemID: String) -> AnyView)?
    /// In debug UI tests only (`LISTORA_FIXTURE_PHOTOS`): "Choose photos" on the signed
    /// agreement adds this folder's first JPEGs, so a test adds known pages without driving the
    /// system picker.
    public var agreementFixturePhotos: URL?

    public init(
        service: any ClientsService,
        sections: ClientPageSections,
        isSignedIn: @escaping @MainActor () -> Bool,
        onSignIn: @escaping @MainActor () -> Void,
    ) {
        self.service = service
        self.sections = sections
        self.isSignedIn = isSignedIn
        self.onSignIn = onSignIn
        directory = ClientDirectoryModel(service: service, isSignedIn: isSignedIn)
    }

    /// The page of one of the side list's rows, beside the sidebar: a screen of its own.
    public func page(for scope: ClientScope) -> some View {
        NavigationStack {
            ClientPageView(scope: scope, environment: self)
        }
    }

    /// The sheet a card of a client's page opens (the Inventory feature's section shows it): the
    /// item's code to change, moving it to another client or to the seller's own, and the way on
    /// to the item's own screen. A change bumps `directory.itemsRevision`, which that section
    /// follows, so the page shows the item where it now belongs.
    public func itemSheet(for item: Components.Schemas.ItemSummary) -> some View {
        ItemSheet(item: ClientItem(item), environment: self)
    }

    /// Settings > Business > Clients: the clients as a list, the way to them in a narrow window.
    public func settingsScreen() -> some View {
        ClientsListView(environment: self)
    }

    /// The line under Settings > Business > Clients; nil until the clients were read.
    public var summary: ClientsSummary? {
        guard directory.hasLoaded else { return nil }
        let count = directory.clients.count
        var text = count == 1 ? "1 client" : "\(count) clients"
        let waiting = directory.unsortedItemCount
        if waiting > 0 {
            text += waiting == 1 ? " · 1 item to sort" : " · \(waiting) items to sort"
        }
        return ClientsSummary(text: text, needsAttention: waiting > 0)
    }
}

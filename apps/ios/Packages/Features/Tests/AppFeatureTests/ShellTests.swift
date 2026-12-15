import APIClient
import Core
import Foundation
import SettingsFeature
import SwiftUI
import Testing
@testable import AppFeature

struct ShellLayoutTests {
    @Test
    func `a wide window has the sidebar, and a narrow or unknown one keeps the tab rail`() {
        #expect(ShellLayout(horizontalSizeClass: .regular) == .sidebar)
        #expect(ShellLayout(horizontalSizeClass: .compact) == .tabRail)
        #expect(ShellLayout(horizontalSizeClass: nil) == .tabRail)
    }
}

struct ShellSelectionTests {
    private let client = ClientScope.client(
        ClientReference(id: "c1", number: 1, name: "Morgan Lee", codeLetters: "ML", colorName: "teal"),
    )

    @Test
    func `the app opens on Today`() {
        let selection = ShellSelection()
        #expect(selection.tab == .today)
        #expect(selection.clientScope == nil)
        #expect(selection.area(layout: .sidebar, hasClients: true) == .tab(.today))
    }

    @Test
    func `a client's page shows beside the sidebar, over the tab the seller was on`() {
        var selection = ShellSelection(tab: .inventory)
        selection.show(client)
        #expect(selection.area(layout: .sidebar, hasClients: true) == .clients)
        #expect(selection.tab == .inventory)
    }

    @Test
    func `a window that narrows shows the tab again, and one that widens shows the client's page again`() {
        var selection = ShellSelection(tab: .sales)
        selection.show(client)
        #expect(selection.area(layout: .tabRail, hasClients: true) == .tab(.sales))
        #expect(selection.area(layout: .sidebar, hasClients: true) == .clients)
    }

    @Test
    func `without the Clients feature there is no client's page to show`() {
        var selection = ShellSelection()
        selection.show(client)
        #expect(selection.area(layout: .sidebar, hasClients: false) == .tab(.today))
    }

    @Test
    func `choosing a tab leaves the client's page`() {
        var selection = ShellSelection()
        selection.show(client)
        selection.show(.tasks)
        #expect(selection.clientScope == nil)
        #expect(selection.area(layout: .sidebar, hasClients: true) == .tab(.tasks))
    }

    @Test
    func `an edited client keeps their page under the new name and color, and a removed one gives it back`() {
        var selection = ShellSelection(tab: .inventory)
        selection.show(client)

        let renamed = ClientScope.client(
            ClientReference(id: "c1", number: 1, name: "Morgan Leigh", codeLetters: "MLE", colorName: "coral"),
        )
        selection.reconcile(with: [.everyone, renamed, .own])
        #expect(selection.clientScope == renamed)

        selection.reconcile(with: [.everyone, .own])
        #expect(selection.clientScope == nil)
        #expect(selection.area(layout: .sidebar, hasClients: true) == .tab(.inventory))

        // With no client's page open, the rows changing moves nothing.
        selection.reconcile(with: [.everyone, renamed])
        #expect(selection.clientScope == nil)
    }
}

@MainActor
struct BusinessFeaturesTests {
    private let data = FileManager.default.temporaryDirectory
        .appending(path: "BusinessFeaturesTests-\(UUID().uuidString)")
    private let defaults = UserDefaults(suiteName: "BusinessFeaturesTests-\(UUID().uuidString)") ?? .standard

    private func dependencies(launchOptions: DebugLaunchOptions = .none) throws -> AppDependencies {
        try AppDependencies(
            configuration: AppConfiguration(
                environment: .dev,
                apiBaseURL: #require(URL(string: "http://127.0.0.1:9")),
                appGroupIdentifier: "group.com.listora.app.dev",
            ),
            version: AppVersion(marketing: "1.0", build: "1"),
            dataDirectory: data,
            profileDirectory: data.appending(path: "profile"),
            listingCopyDirectory: data.appending(path: "copy"),
            defaults: defaults,
            accessGrantStorage: InMemoryAccessGrantStorage(),
            launchOptions: launchOptions,
        )
    }

    @Test
    func `a slot no feature has filled shows nothing, and a filled one shows that feature alone`() {
        // Built here, not by the app: the app's own wiring grows as the consignment features are
        // built, and an empty slot must show nothing whichever of them are wired.
        var business = BusinessFeatures()
        #expect(business.clients == nil)
        #expect(business.clientPage.registered.isEmpty)
        #expect(business.clientPage.views(for: .everyone).isEmpty)
        #expect(business.screens.isEmpty)
        #expect(business.screens.destinations.isEmpty)
        #expect(business.refreshers.isEmpty)
        #expect(business.signOutHandlers.isEmpty)

        // One feature wired: its Business row and its section of a client's page show, and
        // every slot it did not fill is still empty.
        business.screens.register(.money, BusinessScreen { AnyView(EmptyView()) })
        business.clientPage.register(.money) { scope in scope == .own ? nil : AnyView(EmptyView()) }
        #expect(!business.screens.isEmpty)
        #expect(business.screens.destinations == [.money])
        #expect(business.clientPage.registered == [.money])
        #expect(business.clientPage.views(for: .everyone).map(\.section) == [.money])
        #expect(business.clientPage.views(for: .own).isEmpty)
        #expect(business.clients == nil)
        #expect(business.refreshers.isEmpty)
        #expect(business.signOutHandlers.isEmpty)
    }

    @Test
    func `the sample fills every slot: the sidebar's clients, a client's page, and Settings' Business rows`() throws {
        let business = try dependencies(launchOptions: DebugLaunchOptions(showsSampleBusiness: true)).business
        let entries = try #require(business.clients).entries()
        #expect(entries.map(\.title) == ["Everyone", "Client 1", "Client 2", "Client 3", "My own"])
        // A sample client's page has its items, pickups, and money. The real client updates stand
        // aside for the sample (they are read from the server), and nothing stands in for them.
        let drawn = ClientPageSection.allCases.filter { $0 != .updates }
        #expect(business.clientPage.registered == drawn)
        let client = try #require(entries.first { $0.client != nil })
        #expect(business.clientPage.views(for: client).map(\.section) == drawn)
        // The seller's own items have no pickups, no split, and nobody to update.
        #expect(business.clientPage.views(for: .own).map(\.section) == [.inventory])
        #expect(business.screens.destinations == BusinessDestination.allCases)
    }

    @Test
    func `the sample launch option is read from the launch environment`() {
        #expect(DebugLaunchOptions.from(environment: ["LISTORA_SAMPLE_BUSINESS": "1"]).showsSampleBusiness)
        #expect(!DebugLaunchOptions.from(environment: [:]).showsSampleBusiness)
    }

    @Test
    func `every feature's refresh runs when the app opens, and every one forgets at sign-out`() async throws {
        var business = try dependencies().business
        var log: [String] = []
        business.refreshers.append { log.append("clients loaded") }
        business.refreshers.append { log.append("money loaded") }
        business.signOutHandlers.append { log.append("clients forgotten") }

        await business.refresh()
        business.signedOut()

        #expect(log == ["clients loaded", "money loaded", "clients forgotten"])
    }
}

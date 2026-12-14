import SwiftUI
import Testing
@testable import SettingsFeature

@MainActor
struct BusinessScreensTests {
    @Test
    func `no Business rows show in Settings until a feature registers its screen`() {
        let screens = BusinessScreens()
        #expect(screens.isEmpty)
        #expect(screens.destinations.isEmpty)
        #expect(screens.screen(for: .clients) == nil)
        #expect(SettingsScreens().business.isEmpty)
    }

    @Test
    func `the rows show in the section's order, whatever order the features registered in`() {
        var screens = BusinessScreens()
        screens.register(.backup, BusinessScreen { AnyView(EmptyView()) })
        screens.register(.clients, BusinessScreen { AnyView(EmptyView()) })
        screens.register(.money, BusinessScreen { AnyView(EmptyView()) })

        #expect(!screens.isEmpty)
        #expect(screens.destinations == [.clients, .money, .backup])
        #expect(screens.screen(for: .money) != nil)
        #expect(screens.screen(for: .pickups) == nil)
    }

    @Test
    func `a row says its feature's own line when it has one, and its plain words otherwise`() {
        var screens = BusinessScreens()
        let clients = ClientCount()
        screens.register(.clients, BusinessScreen(
            summary: { SettingsSummary("\(clients.count) clients") },
            screen: { AnyView(EmptyView()) },
        ))
        screens.register(.backup, BusinessScreen { AnyView(EmptyView()) })

        #expect(screens.summary(for: .clients) == SettingsSummary("2 clients"))
        // Read each time the row is drawn, so it follows the feature.
        clients.count = 3
        #expect(screens.summary(for: .clients)?.text == "3 clients")
        #expect(screens.summary(for: .backup) == nil)
        #expect(screens.summary(for: .money) == nil)
    }

    @Test
    func `every Business row has a title, a line of plain words, and its own icon`() {
        let all = BusinessDestination.allCases
        #expect(all.map(\.title) == ["Clients", "Pickups", "Money", "Backup", "Client updates"])
        #expect(all.allSatisfy { !$0.subtitle.isEmpty })
        #expect(Set(all.map(\.systemImage)).count == all.count)
    }
}

/// A feature's model, as far as a row's summary reads it.
@MainActor
private final class ClientCount {
    var count = 2
}

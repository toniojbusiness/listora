import SwiftUI

/// A screen of Settings > Business: the consignment side of the seller's business, one row per
/// feature.
public enum BusinessDestination: String, CaseIterable, Hashable, Sendable {
    /// The people the seller sells for.
    case clients
    /// Pickup days, the 90-day clock, and what goes back.
    case pickups
    /// What each client is owed, supplies, and the seller's take-home.
    case money
    /// A copy of the records, kept outside Listora.
    case backup
    /// The messages written for the clients.
    case clientUpdates

    public var title: String {
        switch self {
        case .clients: "Clients"
        case .pickups: "Pickups"
        case .money: "Money"
        case .backup: "Backup"
        case .clientUpdates: "Client updates"
        }
    }

    /// What the row says under its title until its feature has something of its own to say
    /// (``BusinessScreen/summary``).
    var subtitle: String {
        switch self {
        case .clients: "The people you sell for, with their codes and colors"
        case .pickups: "Pickup days, days left, and what goes back"
        case .money: "What each client is owed, your supplies, and your take-home"
        case .backup: "Save a copy of your records outside Listora"
        case .clientUpdates: "Updates written for your clients, ready for you to send"
        }
    }

    var systemImage: String {
        switch self {
        case .clients: "person.2.crop.square.stack"
        case .pickups: "bag"
        case .money: "banknote"
        case .backup: "externaldrive"
        case .clientUpdates: "paperplane"
        }
    }
}

/// One feature's screen in Settings > Business, built by the app (AppFeature), since a feature
/// never imports another.
public struct BusinessScreen {
    let screen: @MainActor () -> AnyView
    /// The line under the row's title, read each time the row is drawn (so it follows the
    /// feature's model): "3 clients", "2 items go back this week". Nil keeps the row's own words.
    let summary: (@MainActor () -> SettingsSummary?)?

    public init(
        summary: (@MainActor () -> SettingsSummary?)? = nil,
        screen: @escaping @MainActor () -> AnyView,
    ) {
        self.summary = summary
        self.screen = screen
    }
}

/// The screens of Settings > Business. A feature that has not registered one has no row, and the
/// section shows only once one has.
public struct BusinessScreens {
    private var screens: [BusinessDestination: BusinessScreen] = [:]

    public init() {}

    /// Sets the screen a row opens; the last one registered wins.
    public mutating func register(_ destination: BusinessDestination, _ screen: BusinessScreen) {
        screens[destination] = screen
    }

    /// The rows to show, in the section's order.
    public var destinations: [BusinessDestination] {
        BusinessDestination.allCases.filter { screens[$0] != nil }
    }

    public var isEmpty: Bool {
        screens.isEmpty
    }

    @MainActor
    func screen(for destination: BusinessDestination) -> AnyView? {
        screens[destination]?.screen()
    }

    @MainActor
    func summary(for destination: BusinessDestination) -> SettingsSummary? {
        screens[destination]?.summary?()
    }
}

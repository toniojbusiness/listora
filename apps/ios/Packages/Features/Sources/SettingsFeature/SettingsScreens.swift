import SwiftUI

/// The screens Settings opens that other features own; the caller (AppFeature) builds them, since
/// a feature never imports another. A nil screen hides its row.
public struct SettingsScreens {
    public var linkAccounts: (@MainActor () -> AnyView)?
    public var marketplaces: (@MainActor () -> AnyView)?
    /// Import listings: bring the listings a seller already has into Listora.
    public var imports: (@MainActor () -> AnyView)?
    /// Listing refresh: how often live listings that haven't sold are refreshed.
    public var listingRefresh: (@MainActor () -> AnyView)?
    /// Price drops: the seller's rules lowering the price of listings that haven't sold.
    public var priceDrops: (@MainActor () -> AnyView)?
    public var notifications: (@MainActor () -> AnyView)?
    public var saleEmails: (@MainActor () -> AnyView)?
    public var packCheck: (@MainActor () -> AnyView)?
    /// Storage bins: where items are kept, and each bin's sticker.
    public var storageBins: (@MainActor () -> AnyView)?
    /// Stickers: the label size, and the folder saved stickers go to.
    public var stickers: (@MainActor () -> AnyView)?
    /// Settings > Business: the consignment features' screens, each registered by the app.
    public var business: BusinessScreens

    /// The screen of one of the rows above; nil for every other destination.
    @MainActor
    func screen(for destination: SettingsDestination) -> AnyView? {
        switch destination {
        case .linkAccounts: linkAccounts?()
        case .marketplaces: marketplaces?()
        case .imports: imports?()
        case .listingRefresh: listingRefresh?()
        case .priceDrops: priceDrops?()
        case .notifications: notifications?()
        case .saleEmails: saleEmails?()
        case .packCheck, .storageBins, .stickers: packingScreen(for: destination)
        case .business, .profile, .descriptionStyle, .people, .help, .legal, .diagnostics, .deleteAccount: nil
        }
    }

    /// Pack check's screens: the setting, the bins, and the stickers.
    @MainActor
    private func packingScreen(for destination: SettingsDestination) -> AnyView? {
        switch destination {
        case .packCheck: packCheck?()
        case .storageBins: storageBins?()
        case .stickers: stickers?()
        default: nil
        }
    }

    public init(
        linkAccounts: (@MainActor () -> AnyView)? = nil,
        marketplaces: (@MainActor () -> AnyView)? = nil,
        imports: (@MainActor () -> AnyView)? = nil,
        listingRefresh: (@MainActor () -> AnyView)? = nil,
        priceDrops: (@MainActor () -> AnyView)? = nil,
        notifications: (@MainActor () -> AnyView)? = nil,
        saleEmails: (@MainActor () -> AnyView)? = nil,
        packCheck: (@MainActor () -> AnyView)? = nil,
        storageBins: (@MainActor () -> AnyView)? = nil,
        stickers: (@MainActor () -> AnyView)? = nil,
        business: BusinessScreens = BusinessScreens(),
    ) {
        self.linkAccounts = linkAccounts
        self.marketplaces = marketplaces
        self.imports = imports
        self.listingRefresh = listingRefresh
        self.priceDrops = priceDrops
        self.notifications = notifications
        self.saleEmails = saleEmails
        self.packCheck = packCheck
        self.storageBins = storageBins
        self.stickers = stickers
        self.business = business
    }
}

/// A screen Settings opens, also from elsewhere in the app (the connection banner opens
/// Marketplaces, the first-run guide Link accounts).
public enum SettingsDestination: Hashable, Sendable {
    case profile
    case linkAccounts
    case marketplaces
    case imports
    case listingRefresh
    case priceDrops
    case notifications
    case saleEmails
    case packCheck
    case storageBins
    case stickers
    case business(BusinessDestination)
    case descriptionStyle
    case people
    case help
    case legal(LegalDocument.Kind)
    case diagnostics
    case deleteAccount
}

import Core
import SwiftUI

/// How the root lays the app out. It follows the window's width class and never the device: a
/// wide window (an iPad, full screen or the larger side of a split) has the sidebar, and a narrow
/// one (an iPhone, an iPad's slide-over or the smaller side of a split) keeps the tab rail.
public enum ShellLayout: Equatable, Sendable {
    case tabRail
    case sidebar

    public init(horizontalSizeClass: UserInterfaceSizeClass?) {
        self = horizontalSizeClass == .regular ? .sidebar : .tabRail
    }
}

/// What fills the window beside the sidebar or above the tab rail: one of the tabs' screens, or a
/// client's page.
public enum ShellArea: Hashable, Sendable {
    case tab(AppTab)
    case clients
}

/// Where the seller is in the app: the tab they are on, and, in a window with a sidebar, the
/// client whose page they opened from it. The tab is kept under a client's page, so a window that
/// narrows (and loses its sidebar) shows that tab again, and one that widens shows the page again.
public struct ShellSelection: Equatable, Sendable {
    public private(set) var tab: AppTab
    /// The sidebar row the seller chose under Clients, if any.
    public private(set) var clientScope: ClientScope?

    public init(tab: AppTab = .today, clientScope: ClientScope? = nil) {
        self.tab = tab
        self.clientScope = clientScope
    }

    /// Opens a tab's screen, leaving any client's page.
    public mutating func show(_ tab: AppTab) {
        self.tab = tab
        clientScope = nil
    }

    /// Opens a client's page (or Everyone, My own, To sort) from the sidebar.
    public mutating func show(_ scope: ClientScope) {
        clientScope = scope
    }

    /// What the window shows. A client's page shows only where the sidebar that leads to it does
    /// and while the Clients feature is there to draw it; otherwise the tab under it.
    public func area(layout: ShellLayout, hasClients: Bool) -> ShellArea {
        clientScope != nil && layout == .sidebar && hasClients ? .clients : .tab(tab)
    }

    /// Follows the sidebar's rows as they change: a client who was edited keeps their page under
    /// their new name or color, and one who is gone gives the page back to the tab.
    public mutating func reconcile(with entries: [ClientScope]) {
        guard let current = clientScope else { return }
        clientScope = entries.first { $0.key == current.key }
    }
}

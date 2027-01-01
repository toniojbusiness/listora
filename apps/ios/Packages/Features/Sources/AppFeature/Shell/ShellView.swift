import Core
import DesignSystem
import SwiftUI

/// The signed-in app's frame: the tabs' screens (and, beside a sidebar, a client's page over
/// them), with the tab rail under them in a narrow window and the sidebar beside them in a wide
/// one (``ShellLayout``). The screens are one `TabView` of the five tabs in both, at the same
/// place in the view tree, so a window that changes width (an iPad turned, split, or slid over)
/// keeps every screen's state: only the rail and the sidebar trade places.
struct ShellView<Screen: View>: View {
    @Binding var selection: ShellSelection
    /// The sidebar's clients and their pages; nil until the Clients feature is wired.
    let clients: ClientsShell?
    let profile: SidebarProfile
    /// What waits in a tab: the rail's and the sidebar's badge.
    let badge: @MainActor (AppTab) -> Int
    let onOpenSettings: @MainActor () -> Void
    /// What shows over the screens and above the rail, whichever tab or client page is open (the
    /// short note once a sticker is saved).
    var overScreens: AnyView?
    @ViewBuilder let screen: @MainActor (AppTab) -> Screen
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var layout: ShellLayout {
        ShellLayout(horizontalSizeClass: horizontalSizeClass)
    }

    private var area: ShellArea {
        selection.area(layout: layout, hasClients: clients != nil)
    }

    private var clientEntries: [ClientScope] {
        clients?.entries() ?? []
    }

    var body: some View {
        HStack(spacing: 0) {
            if layout == .sidebar {
                Sidebar(
                    tabs: AppTab.allCases.map { tab in
                        let count = badge(tab)
                        return SidebarTab(tab: tab, badge: count, badgeDescription: tab.badgeDescription(count))
                    },
                    clients: clientEntries,
                    area: area,
                    clientScope: selection.clientScope,
                    profile: profile,
                    onSelectTab: { selection.show($0) },
                    onSelectClient: { selection.show($0) },
                    onOpenSettings: onOpenSettings,
                )
                .transition(.move(edge: .leading).combined(with: .opacity))
            }
            screens
                .tabRail(railItems, selection: tabBinding, isReplaced: layout == .sidebar)
        }
        .animation(Motion.animation(Motion.standard, reduceMotion: reduceMotion), value: layout)
        // A client edited elsewhere keeps their page; one who is gone gives it back to the tab.
        .onChange(of: clientEntries) { _, entries in
            selection.reconcile(with: entries)
        }
    }

    /// The five tabs' screens, and over them the page of the sidebar's chosen client. The page
    /// is not a sixth tab: a narrow window keeps four tabs and moves the rest into the system's
    /// More list, which put Sales behind a back button once the account had clients. Under the
    /// page the tab keeps its state, out of VoiceOver's and a tap's reach.
    private var screens: some View {
        TabView(selection: tabBinding) {
            ForEach(AppTab.allCases) { tab in
                Tab(tab.title, systemImage: tab.systemImage, value: tab) {
                    // The rail or the sidebar stands in for the system tab bar, which TabView
                    // still drives.
                    screen(tab)
                        .toolbar(.hidden, for: .tabBar)
                }
            }
        }
        .accessibilityHidden(area == .clients)
        .overlay {
            if area == .clients, let clients {
                clientPage(clients)
            }
        }
        .overlay { overScreens }
    }

    /// The page of the sidebar's chosen row. Each row's page is its own, so one client's place
    /// in their page never carries over to the next client's.
    @ViewBuilder
    private func clientPage(_ clients: ClientsShell) -> some View {
        if let scope = selection.clientScope {
            clients.page(scope)
                .id(scope.key)
        }
    }

    private var tabBinding: Binding<AppTab> {
        Binding(get: { selection.tab }, set: { selection.show($0) })
    }

    private var railItems: [TabRailItem<AppTab>] {
        AppTab.allCases.map { tab in
            let count = badge(tab)
            return TabRailItem(
                id: tab,
                title: tab.title,
                systemImage: tab.systemImage,
                badge: count,
                badgeDescription: tab.badgeDescription(count),
                isTag: tab.isTag,
            )
        }
    }
}

import Core
import DesignSystem
import SwiftUI
import UIKit

/// One of the tabs as a sidebar row.
struct SidebarTab: Identifiable {
    let tab: AppTab
    /// What waits in the tab (0 shows none), and how VoiceOver reads it ("2 need you").
    let badge: Int
    let badgeDescription: String?

    var id: AppTab {
        tab
    }
}

/// The seller's own row at the foot of the sidebar, which opens their profile and settings.
struct SidebarProfile {
    let name: String
    let initials: String
    let photo: UIImage?
    /// A marketplace connection needs the seller: the row says so.
    let needsAttention: Bool
}

/// The side list of a wide window, in place of the tab rail: the five areas of the app, then the
/// clients (Everyone, each client by number with their color, My own) once the Clients feature
/// lists them, and the seller's profile at the foot. Each row is a button, the current one
/// selected, with a tab's badge as its value, like the rail's. Its text stops growing at the
/// first accessibility sizes, so the column keeps its width, with the large content viewer on a
/// long press.
struct Sidebar: View {
    /// The column's width: the system's sidebar is about as wide.
    static let width: CGFloat = 280

    let tabs: [SidebarTab]
    let clients: [ClientScope]
    let area: ShellArea
    let clientScope: ClientScope?
    let profile: SidebarProfile
    let onSelectTab: @MainActor (AppTab) -> Void
    let onSelectClient: @MainActor (ClientScope) -> Void
    let onOpenSettings: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Wordmark(size: 30)
                .padding(.horizontal, Spacing.md)
                .padding(.top, Spacing.md)
                .padding(.bottom, Spacing.sm)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    ForEach(tabs) { item in
                        tabRow(item)
                    }
                    if !clients.isEmpty {
                        SectionHeader("Clients")
                            .padding(.horizontal, Spacing.sm)
                            .padding(.top, Spacing.lg)
                            .padding(.bottom, Spacing.xxs)
                        ForEach(clients, id: \.key) { scope in
                            clientRow(scope)
                        }
                    }
                }
                .padding(.horizontal, Spacing.xs)
                .padding(.bottom, Spacing.md)
            }
            profileRow
        }
        .frame(width: Self.width)
        .background(Palette.surface.color.ignoresSafeArea())
        .overlay(alignment: .trailing) {
            Rectangle()
                .fill(Palette.separator)
                .frame(width: 1)
                .ignoresSafeArea()
                .accessibilityHidden(true)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sidebar")
    }

    // MARK: Rows

    private func tabRow(_ item: SidebarTab) -> some View {
        let isSelected = area == .tab(item.tab)
        return Button {
            onSelectTab(item.tab)
        } label: {
            SidebarRowLabel(title: item.tab.title, isSelected: isSelected) {
                tabIcon(item.tab, isSelected: isSelected)
            } trailing: {
                if item.badge > 0 {
                    Text(item.badge > 99 ? "99+" : "\(item.badge)")
                        .font(Typography.label.monospacedDigit())
                        .foregroundStyle(Palette.onDanger)
                        .padding(.horizontal, 6)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(Palette.danger, in: Capsule())
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.tab.title)
        .accessibilityValue(item.badge > 0 ? item.badgeDescription ?? "\(item.badge)" : "")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer {
            Label(item.tab.title, systemImage: item.tab.systemImage)
        }
        .sensoryFeedback(.selection, trigger: isSelected) { _, selected in selected }
    }

    /// A tab's symbol; Add's is printed on a small clay tag, as on the rail.
    @ViewBuilder
    private func tabIcon(_ tab: AppTab, isSelected: Bool) -> some View {
        if tab.isTag {
            Image(systemName: tab.systemImage)
                .font(Typography.label)
                .foregroundStyle(Palette.onBrand)
                .frame(width: 28, height: 28)
                .background(Palette.brand, in: RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
        } else {
            Image(systemName: tab.systemImage)
                .font(isSelected ? Typography.headline : Typography.body)
                .symbolVariant(isSelected ? .fill : .none)
                .foregroundStyle(isSelected ? Palette.brand : Palette.textSecondary)
                .frame(width: 28, height: 28)
        }
    }

    private func clientRow(_ scope: ClientScope) -> some View {
        let isSelected = area == .clients && clientScope?.key == scope.key
        return Button {
            onSelectClient(scope)
        } label: {
            SidebarRowLabel(title: scope.title, isSelected: isSelected) {
                Self.mark(for: scope)
            } trailing: {
                EmptyView()
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(scope.title)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer {
            Text(scope.title)
        }
        .accessibilityIdentifier("sidebar.clients.\(scope.key)")
        .sensoryFeedback(.selection, trigger: isSelected) { _, selected in selected }
    }

    /// A client's color with their code letters; a plain mark for the views that are no one
    /// client's.
    static func mark(for scope: ClientScope) -> ClientMark {
        switch scope {
        case let .client(client):
            ClientMark(
                ClientColor.named(client.colorName, clientNumber: client.number),
                letters: client.codeLetters,
                size: .row,
            )
        case .everyone: ClientMark(nil, systemImage: "person.2", size: .row)
        case .own: ClientMark(nil, systemImage: "person", size: .row)
        case .unsorted: ClientMark(nil, systemImage: "tray", size: .row)
        }
    }

    private var profileRow: some View {
        Button(action: onOpenSettings) {
            HStack(spacing: Spacing.sm) {
                Avatar(initials: profile.initials, image: profile.photo, size: .toolbar)
                VStack(alignment: .leading, spacing: 2) {
                    Text(profile.name)
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.textPrimary)
                        .lineLimit(1)
                    Text(profile.needsAttention ? "A marketplace needs attention" : "Profile and settings")
                        .font(Typography.caption)
                        .foregroundStyle(profile.needsAttention ? Palette.warning : Palette.textSecondary)
                        .lineLimit(2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "gearshape")
                    .font(Typography.body)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.md)
            .padding(.vertical, Spacing.sm)
            .frame(minHeight: Layout.minimumTapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(Palette.separator)
                .frame(height: 1)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Profile and settings")
        .accessibilityValue(profile.needsAttention ? "A marketplace connection needs attention" : "")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("sidebar.settings")
    }
}

/// A sidebar row's face: a leading mark, the title, an optional trailing count, on the brand's
/// soft clay when it is the current one. At least the minimum tap target tall.
private struct SidebarRowLabel<Leading: View, Trailing: View>: View {
    let title: String
    let isSelected: Bool
    @ViewBuilder let leading: Leading
    @ViewBuilder let trailing: Trailing

    var body: some View {
        HStack(spacing: Spacing.sm) {
            leading
            Text(title)
                .font(isSelected ? Typography.headline : Typography.body)
                .foregroundStyle(Palette.textPrimary)
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
            trailing
        }
        .padding(.horizontal, Spacing.sm)
        .padding(.vertical, Spacing.xs)
        .frame(minHeight: Layout.minimumTapTarget)
        .background(
            isSelected ? Palette.brandSoft.color : .clear,
            in: RoundedRectangle(cornerRadius: Radius.medium, style: .continuous),
        )
        .contentShape(Rectangle())
    }
}

#Preview {
    let first = ClientReference(id: "1", number: 1, name: "Morgan Lee", codeLetters: "ML", colorName: "magenta")
    let second = ClientReference(id: "2", number: 2, name: "Priya Shah", codeLetters: "PS", colorName: "teal")
    return HStack(spacing: 0) {
        Sidebar(
            tabs: AppTab.allCases.map { SidebarTab(tab: $0, badge: $0 == .tasks ? 2 : 0, badgeDescription: nil) },
            clients: [.everyone, .client(first), .client(second), .own],
            area: .clients,
            clientScope: .client(first),
            profile: SidebarProfile(name: "Sam Rivera", initials: "SR", photo: nil, needsAttention: false),
            onSelectTab: { _ in },
            onSelectClient: { _ in },
            onOpenSettings: {},
        )
        Palette.background.color
    }
}

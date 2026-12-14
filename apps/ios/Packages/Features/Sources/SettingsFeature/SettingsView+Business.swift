import DesignSystem
import SwiftUI

/// The Business section: the consignment side of the seller's business (clients, pickups, money,
/// backup, client updates), a row for each feature the app has registered a screen for
/// (``BusinessScreens``). On an iPhone it is the way to them; a wide window also lists the
/// clients in its sidebar.
extension SettingsView {
    @ViewBuilder
    var businessSection: some View {
        let business = screens.business
        if !business.isEmpty {
            Section {
                ForEach(business.destinations, id: \.self) { destination in
                    let summary = business.summary(for: destination)
                    NavigationLink(value: SettingsDestination.business(destination)) {
                        ListRow(
                            destination.title,
                            subtitle: summary?.text ?? destination.subtitle,
                            systemImage: destination.systemImage,
                        ) {
                            if summary?.needsAttention == true {
                                StatusBadge("Needs attention", tone: .actionNeeded)
                            }
                        }
                    }
                    .accessibilityIdentifier("settings.business.\(destination.rawValue)")
                }
            } header: {
                SectionHeader("Business")
            }
            .listRowBackground(Palette.surface.color)
        }
    }
}

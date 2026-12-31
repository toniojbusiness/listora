import DesignSystem
import SwiftUI

/// A sold item's shops, folded away under one line: its listings, their actions, and its schedule.
struct FoldedShops<Content: View>: View {
    @ViewBuilder let content: Content
    @State private var isOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.lg) {
            Button { isOpen.toggle() } label: {
                ListRow(
                    isOpen ? "Hide shops and listings" : "Shops and listings",
                    subtitle: "Where it was for sale, and what you can still change there",
                    systemImage: isOpen ? "chevron.up" : "storefront",
                )
                .cardStyle(.flat)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("item.shops.toggle")
            if isOpen {
                content
            }
        }
        .motion(value: isOpen)
    }
}

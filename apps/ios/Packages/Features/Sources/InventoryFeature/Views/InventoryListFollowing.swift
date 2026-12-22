import DesignSystem
import SwiftUI

extension View {
    /// Tells the list while this row of `itemID` is on screen, so it loads the next page before
    /// she reaches the end and reads again a part that may have changed since it was read. The
    /// read is the list's own, so it goes on when the row scrolls away.
    func onScreen(in model: InventoryListModel, itemID: String) -> some View {
        onAppear { Task { await model.rowAppeared(itemID) } }
            .onDisappear { model.rowDisappeared(itemID) }
    }
}

/// How many items are loaded and how many there are in all for what she is looking at ("120 of
/// 456 items"), under the quick filters, where it stays in sight while the items scroll.
struct LoadedCount: View {
    let model: InventoryListModel

    var body: some View {
        if let label = model.countLabel {
            Text(label)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .padding(.horizontal, Spacing.md)
                .padding(.bottom, Spacing.xxs)
                .accessibilityIdentifier("inventory.count")
        }
    }
}

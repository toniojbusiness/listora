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

extension View {
    /// Reads the list's rows on screen again, in place, when the app comes back to the front
    /// and when what was changing her items without the list's doing ends
    /// (`InventoryEnvironment.isChangingItems`).
    func readsAgain(_ model: InventoryListModel, after isChangingItems: (@MainActor () -> Bool)?) -> some View {
        modifier(ReadsAgain(model: model, isChangingItems: isChangingItems))
    }
}

private struct ReadsAgain: ViewModifier {
    let model: InventoryListModel
    let isChangingItems: (@MainActor () -> Bool)?
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            // Back from the background, where anything may have changed meanwhile.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    Task { await model.refresh() }
                }
            }
            // A check of her shops, an import, or a change this device was making ended.
            .onChange(of: isChangingItems?() ?? false) { _, changing in
                if !changing {
                    Task { await model.refresh() }
                }
            }
    }
}

extension View {
    /// Shows the scrolled list from its top each time it starts over from a first page (another
    /// search, filter, or order), wherever she had scrolled to in the list before it.
    func showsFromTop(whenStartingOver model: InventoryListModel) -> some View {
        modifier(ShowsFromTop(model: model))
    }
}

private struct ShowsFromTop: ViewModifier {
    let model: InventoryListModel
    @State private var position = ScrollPosition(edge: .top)

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .onChange(of: model.listStarts) { position.scrollTo(edge: .top) }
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

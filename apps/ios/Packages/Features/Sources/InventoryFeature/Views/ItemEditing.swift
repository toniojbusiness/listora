import DesignSystem
import ListoraAPI
import SwiftUI

/// "Edit" in the item screen's bar, for an item that is already saved, and the sheet it opens
/// (the review feature's editor, `InventoryEnvironment.editScreen`): the item's details,
/// measurements, list price, and cost, with Save and Cancel. A draft has none: it is reviewed.
struct ItemEditing: ViewModifier {
    let environment: InventoryEnvironment
    /// The item on the screen; nil until it is read.
    let item: Item?
    /// Runs once a change was saved, so the screen shows the item as it is now.
    let onSaved: @MainActor () -> Void
    @State private var isEditing = false

    func body(content: Content) -> some View {
        content
            .toolbar {
                if environment.editScreen != nil, let item, item.status.value1 != .draft {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Edit") { isEditing = true }
                            .accessibilityIdentifier("item.edit")
                    }
                }
            }
            .sheet(isPresented: $isEditing) {
                if let item, let screen = environment.editScreen {
                    screen(item.id) { saved in
                        isEditing = false
                        if saved {
                            onSaved()
                        }
                    }
                }
            }
    }
}

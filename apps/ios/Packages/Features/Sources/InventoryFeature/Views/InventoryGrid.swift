import DesignSystem
import SwiftUI

/// The columns of the Inventory tab's grid: one at accessibility sizes, so titles and statuses
/// keep their full width; otherwise as many of at least 150 points as fit (two on every iPhone).
struct InventoryGrid: Equatable {
    static let minimumCellWidth: CGFloat = 150

    let isAccessibilitySize: Bool

    var columns: [GridItem] {
        if isAccessibilitySize {
            [GridItem(.flexible())]
        } else {
            [GridItem(.adaptive(minimum: Self.minimumCellWidth), spacing: Spacing.md, alignment: .top)]
        }
    }

    /// How many columns fill `width`.
    func count(in width: CGFloat) -> Int {
        isAccessibilitySize ? 1 : max(1, Int((width + Spacing.md) / (Self.minimumCellWidth + Spacing.md)))
    }
}

/// An item in the navigation path.
struct ItemRoute: Hashable {
    let itemID: String
    /// Opens List everywhere once the item has loaded (List it now, after saving it).
    var listsEverywhere = false
}

import SwiftUI

/// The arithmetic of a photo wall, apart from its view so it can be tested: how many columns fit,
/// and which card goes in which.
public enum PhotoWall {
    /// How wide a column wants to be: large cards, three across beside the sidebar on an iPad in
    /// landscape.
    public static let idealColumnWidth: CGFloat = 232

    /// The narrowest a column may get to keep two of them: two columns on every iPhone.
    public static let minimumColumnWidth: CGFloat = 136

    /// A photo's width over its height when the caller does not know it: a portrait 4:5.
    public static let defaultPhotoAspectRatio: CGFloat = 0.8

    /// How tall a card is for its width when the caller gives no estimate: a 4:5 photo and about
    /// two lines under it.
    public static let defaultHeightRatio: CGFloat = 1.6

    /// The columns a wall `width` wide has: as many of `idealColumnWidth` as fit with `spacing`
    /// between them, and two narrower ones (down to `minimumColumnWidth`) where fewer than two
    /// do, so an iPhone's wall is still a wall. One column only in a window too narrow for that.
    /// `scale` widens both widths: 2 at accessibility text sizes.
    public static func columnCount(width: CGFloat, scale: CGFloat = 1, spacing: CGFloat = Spacing.md) -> Int {
        guard width > 0, scale > 0 else { return 1 }
        let ideal = Int((width + spacing) / (idealColumnWidth * scale + spacing))
        if ideal >= 2 {
            return ideal
        }
        return (width + spacing) / (minimumColumnWidth * scale + spacing) >= 2 ? 2 : 1
    }

    /// Deals cards of the given heights into `columns` columns: each card, in order, into the
    /// shortest column so far (the leftmost of equals), so the columns end about level and the
    /// first cards stay at the top. Returns each column's card indices, in order.
    public static func distribute(heights: [CGFloat], columns: Int) -> [[Int]] {
        let count = max(columns, 1)
        var indices = [[Int]](repeating: [], count: count)
        var totals = [CGFloat](repeating: 0, count: count)
        for (index, height) in heights.enumerated() {
            let shortest = totals.indices.min { totals[$0] < totals[$1] } ?? 0
            indices[shortest].append(index)
            totals[shortest] += max(height, 0)
        }
        return indices
    }
}

/// A wall of photo cards, like a pinboard: as many columns as fit the width, each card as tall as
/// its photo makes it, dealt so the columns end about level. Put it in a scroll view; each column
/// is lazy, so a long wall builds only the cards on screen. At accessibility text sizes the
/// columns are twice as wide, so an iPhone shows one.
///
/// `heightRatio` estimates a card's height over its width (the photo's, plus the text under it);
/// it only balances the columns, so an estimate is enough.
public struct PhotoCardWall<Item: Identifiable, Card: View>: View {
    private let items: [Item]
    private let heightRatio: (Item) -> CGFloat
    private let card: (Item) -> Card
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    public init(
        _ items: [Item],
        heightRatio: @escaping (Item) -> CGFloat = { _ in PhotoWall.defaultHeightRatio },
        @ViewBuilder card: @escaping (Item) -> Card,
    ) {
        self.items = items
        self.heightRatio = heightRatio
        self.card = card
    }

    private var columns: [[Item]] {
        let count = PhotoWall.columnCount(width: width, scale: dynamicTypeSize.isAccessibilitySize ? 2 : 1)
        return PhotoWall.distribute(heights: items.map(heightRatio), columns: count)
            .map { column in column.map { items[$0] } }
    }

    public var body: some View {
        HStack(alignment: .top, spacing: Spacing.md) {
            // Nothing is built until the width is known: one column of every card would start
            // every photo loading at once.
            if width > 0 {
                ForEach(Array(columns.enumerated()), id: \.offset) { _, column in
                    LazyVStack(spacing: Spacing.md) {
                        ForEach(column) { item in
                            card(item)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .top)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .top)
        .onGeometryChange(for: CGFloat.self) { proxy in
            proxy.size.width
        } action: { newWidth in
            width = newWidth
        }
    }
}

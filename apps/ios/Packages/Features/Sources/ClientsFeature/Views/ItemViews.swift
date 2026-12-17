import Core
import DesignSystem
import SwiftUI

/// An item's cover photo in a rounded tile, or a quiet placeholder.
struct ItemThumbnail: View {
    let item: ClientItem
    var side: CGFloat = 56

    var body: some View {
        Palette.surfaceSecondary.color
            .overlay {
                RemoteImage(url: item.thumbnailURL) {
                    Image(systemName: "photo")
                        .font(Typography.body)
                        .foregroundStyle(Palette.textSecondary)
                }
            }
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// The item's code as a bright tag in its client's color; "No code" in the tone that asks for
/// the seller while a client's item still waits for one; nothing for an item that has no client.
struct ItemCodeTag: View {
    let item: ClientItem

    var body: some View {
        if let code = item.code, let client = item.client {
            BrightTag(code, style: .client(client.color))
        } else if item.needsCode {
            BrightTag("No code", systemImage: "exclamationmark.circle", style: .tone(.actionNeeded))
        }
    }
}

/// An item's tick while its list is being selected from; hidden otherwise.
enum ItemTick {
    case hidden
    case unticked
    case ticked

    init(isSelected: Bool) {
        self = isSelected ? .ticked : .unticked
    }
}

/// An item in a lined-up list, for cross-checking: photo, code, title, then price and status at
/// the end. At accessibility text sizes the price and status go under the title, so nothing is
/// cut short.
struct LinedUpItemRow: View {
    let item: ClientItem
    var tick = ItemTick.hidden
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let isAccessibilitySize = dynamicTypeSize.isAccessibilitySize
        let outer = isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.xs))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.sm))
        outer {
            HStack(alignment: .center, spacing: Spacing.sm) {
                if tick != .hidden {
                    Image(systemName: tick == .ticked ? "checkmark.circle.fill" : "circle")
                        .font(Typography.title3)
                        .foregroundStyle(tick == .ticked ? Palette.brand : Palette.textSecondary)
                }
                ItemThumbnail(item: item)
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    ItemCodeTag(item: item)
                    Text(item.displayTitle)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                        .lineLimit(isAccessibilitySize ? nil : 2)
                        .multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            VStack(alignment: isAccessibilitySize ? .leading : .trailing, spacing: Spacing.xxs) {
                if let price = item.priceText {
                    Text(price)
                        .font(Typography.number)
                        .foregroundStyle(Palette.textPrimary)
                }
                Text(item.statusLabel)
                    .font(Typography.footnote)
                    .foregroundStyle(item.isSold ? Palette.success : Palette.textSecondary)
            }
        }
        .padding(.vertical, Spacing.xs)
        .frame(minHeight: Layout.minimumTapTarget)
        .contentShape(Rectangle())
    }
}

/// An item as a button: one element for VoiceOver, read as whose it is, its code, title, price,
/// and status, and found by UI tests by its code (`clients.item.JR044`).
struct ItemButton<Label: View>: View {
    let item: ClientItem
    var tick = ItemTick.hidden
    let action: @MainActor () -> Void
    @ViewBuilder let label: Label

    var body: some View {
        Button(action: action) {
            label
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.spokenSummary)
        .accessibilityAddTraits(tick == .ticked ? .isSelected : [])
        .accessibilityIdentifier("clients.item.\(item.code ?? item.id)")
    }
}

/// An item as a large photo card of the wall: its photo, its client's color, and bright tags for
/// its code, price, and status.
struct ItemPhotoCard: View {
    let item: ClientItem

    /// How tall the card is for its width, so the wall's columns end about level.
    static func heightRatio(_ item: ClientItem) -> CGFloat {
        1 / min(max(item.photoAspectRatio ?? PhotoWall.defaultPhotoAspectRatio, 0.5), 2) + 0.5
    }

    var body: some View {
        PhotoCard(
            title: item.displayTitle,
            aspectRatio: item.photoAspectRatio ?? PhotoWall.defaultPhotoAspectRatio,
            clientColor: item.client?.color,
        ) {
            RemoteImage(url: item.photoURL, preview: item.thumbnailURL) {
                Image(systemName: "photo")
                    .font(Typography.largeTitle)
                    .foregroundStyle(Palette.textSecondary)
            }
        } tags: {
            ItemCodeTag(item: item)
            if let price = item.priceText {
                BrightTag(price, style: .ink)
            }
            if let sold = item.soldLabel() {
                BrightTag(sold, systemImage: "checkmark", style: .tone(.success))
            } else {
                BrightTag(item.statusLabel, style: .plain)
            }
        }
    }
}

/// How a scope's items show: large photo cards, or a plain lined-up list for cross-checking.
enum ItemsLayout: String, CaseIterable, Identifiable {
    case wall
    case list

    var id: Self {
        self
    }

    var title: String {
        switch self {
        case .wall: "Photos"
        case .list: "List"
        }
    }
}

/// One list of items in the state it is in: being read, failed with a way to try again, empty,
/// or its items, as a wall or lined up. It scrolls with the page it is on.
struct ItemsListView: View {
    let list: ClientItemsModel
    var layout: ItemsLayout = .list
    /// What an empty list says.
    var emptyMessage = "No items yet."
    let onOpen: @MainActor (ClientItem) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if case let .failed(message) = list.phase {
                Banner(
                    "Couldn't load these items",
                    message: message,
                    tone: .failed,
                    action: Banner.Action("Try again") { Task { await list.load() } },
                )
            }
            ItemLines(
                items: list.items,
                phase: list.phase,
                isCutShort: list.isCutShort,
                layout: layout,
                emptyMessage: emptyMessage,
                onOpen: onOpen,
            )
        }
    }
}

/// Some items of a list in the state the list is in: being read, empty, or the items, as a wall
/// or lined up. A list that failed with nothing read shows nothing here: whoever shows the lines
/// says why, once.
struct ItemLines: View {
    let items: [ClientItem]
    let phase: ClientItemsModel.Phase
    /// True when the list has more items than it reads, so these are not all of them.
    var isCutShort = false
    var layout: ItemsLayout = .list
    /// What an empty list says.
    var emptyMessage = "No items yet."
    let onOpen: @MainActor (ClientItem) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if items.isEmpty {
                switch phase {
                case .idle, .loading:
                    SkeletonList(count: 3, label: "Loading items")
                case .loaded:
                    Text(emptyMessage)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, Spacing.xs)
                case .failed:
                    EmptyView()
                }
            } else {
                lines
                if isCutShort {
                    Text("Showing the first \(ClientItemsModel.maxItems) items.")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                }
            }
        }
    }

    @ViewBuilder
    private var lines: some View {
        switch layout {
        case .wall:
            PhotoCardWall(items, heightRatio: ItemPhotoCard.heightRatio) { item in
                ItemButton(item: item) {
                    onOpen(item)
                } label: {
                    ItemPhotoCard(item: item)
                }
            }
        case .list:
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(items) { item in
                    ItemButton(item: item) {
                        onOpen(item)
                    } label: {
                        LinedUpItemRow(item: item)
                    }
                    if item.id != items.last?.id {
                        Divider().overlay(Palette.separator.color)
                    }
                }
            }
            .padding(.horizontal, Spacing.sm)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: Radius.medium, style: .continuous))
        }
    }
}

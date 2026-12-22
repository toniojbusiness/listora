import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// One item: cover photo, title, client code (when it has one), status, price, and its status on
/// each marketplace. The title gets the row's full width; the price sits at the end of the code
/// line. At accessibility sizes the photo goes above the text and the price under the code line,
/// so nothing breaks mid-word.
struct InventoryRow: View {
    let item: ItemSummary
    /// Select mode, and whether the item is chosen.
    var isSelecting = false
    var isSelected = false
    /// Leaves room under the chevron for the item's "Save sticker" button (``SaveStickerSlot``).
    var hasStickerSlot = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let isAccessibilitySize = dynamicTypeSize.isAccessibilitySize
        let outer = isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.sm))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.sm))
        let meta = isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.xxs))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.xs))
        outer {
            PhotoView(url: item.coverPhoto?.urls?.thumbnail, cornerRadius: Radius.medium)
                .frame(width: 72, height: 72)
                .overlay(alignment: .topTrailing) {
                    if isSelecting {
                        SelectionMark(isSelected: isSelected).padding(Spacing.xxs)
                    }
                }
            HStack(alignment: .top, spacing: Spacing.xs) {
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(item.title ?? "Untitled item")
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                        .lineLimit(isAccessibilitySize ? nil : 2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    meta {
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                            // The client's code on their color, as on a client's page.
                            if let code = item.clientCode, let color = item.clientColor {
                                BrightTag(code, style: .client(color))
                            }
                            Text(item.standingLabel)
                                .font(Typography.footnote)
                                .foregroundStyle(Palette.textSecondary)
                        }
                        .frame(maxWidth: isAccessibilitySize ? nil : .infinity, alignment: .leading)
                        if let price = item.shownPrice {
                            Text(Formatting.money(price))
                                .font(Typography.price)
                                .foregroundStyle(Palette.brand)
                                .fixedSize()
                        }
                    }
                    if item.needsYou {
                        NeedsYouBadge(item: item)
                    }
                    if !item.listings.isEmpty {
                        FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xs) {
                            ForEach(item.listings, id: \.listingId) { listing in
                                MarketplaceBadge(listing: listing)
                            }
                        }
                        .padding(.top, Spacing.xxs)
                    } else if let note = item.noListingsNote {
                        Text(note)
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                    }
                }
                if !isSelecting {
                    VStack(alignment: .trailing, spacing: Spacing.xxs) {
                        Image(systemName: "chevron.right")
                            .font(Typography.smallEmphasis)
                            .foregroundStyle(Palette.textSecondary)
                            .padding(.top, Spacing.xxs)
                            .accessibilityHidden(true)
                        if hasStickerSlot {
                            SaveStickerSlot()
                        }
                    }
                }
            }
        }
        // A long list is ruled, not boxed, so it stays calm at a hundred items.
        .cardStyle(.ruled, padding: Spacing.sm)
        .background {
            if isSelected {
                RoundedRectangle(cornerRadius: Radius.medium, style: .continuous)
                    .fill(Palette.brandSoft)
                    .padding(.horizontal, -Spacing.xs)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// One item in the grid: its cover photo, large and square, on a tag hanging from the row's rail,
/// with the item's status on it; then, on the page under the tag, the title, price, and SKU, and
/// each marketplace's status as a line in the server's words, in full.
struct InventoryGridCell: View {
    let item: ItemSummary
    /// Select mode, and whether the item is chosen.
    var isSelecting = false
    var isSelected = false
    /// Leaves the photo's top corner for the item's "Save sticker" button (``SaveStickerSlot``).
    var hasStickerSlot = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            HangingTag(railOverhang: Spacing.md / 2) { photo }
                .padding(.bottom, Spacing.xxs)
            Text(item.title ?? "Untitled item")
                .font(Typography.headline)
                .foregroundStyle(Palette.textPrimary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            // The price with the code beside it, or under it where the two do not fit on one line
            // (a three-column grid, a long price): a code is one word and never breaks in two.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                    price
                    codeTag
                }
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    price
                    codeTag
                }
            }
            if !item.listings.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    ForEach(item.listings, id: \.listingId) { listing in
                        MarketplaceStatusLine(listing: listing)
                    }
                }
            } else if let note = item.noListingsNote {
                Text(note)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var price: some View {
        if let price = item.shownPrice {
            Text(Formatting.money(price))
                .font(Typography.price)
                .foregroundStyle(Palette.brand)
                .fixedSize()
        }
    }

    /// The client's code on their color, as on a client's page, on one line.
    @ViewBuilder
    private var codeTag: some View {
        if let code = item.clientCode, let color = item.clientColor {
            BrightTag(code, style: .client(color))
                .fixedSize()
        }
    }

    private var photo: some View {
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                // The thumbnail is sized to fill the widest cell sharply; the listing photo is
                // ten times its bytes.
                PhotoView(url: item.coverPhoto?.urls?.thumbnail, cornerRadius: Radius.small)
            }
            .overlay(alignment: .topLeading) {
                Chip(item.standingLabel)
                    .padding(Spacing.xs)
            }
            .overlay(alignment: .topTrailing) {
                if isSelecting {
                    SelectionMark(isSelected: isSelected).padding(Spacing.xs)
                } else if hasStickerSlot {
                    SaveStickerSlot().padding(Spacing.xxs)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if item.needsYou, !isSelecting {
                    NeedsYouBadge(item: item).padding(Spacing.xs)
                }
            }
            .overlay {
                if isSelected {
                    RoundedRectangle(cornerRadius: Radius.small, style: .continuous)
                        .strokeBorder(Palette.brand.color, lineWidth: 3)
                }
            }
    }
}

/// "eBay: Active (confirmed by eBay)" as one line of text in the status's tone, with its icon:
/// the grid's lighter form of ``MarketplaceBadge``. The label is the server's, in full.
struct MarketplaceStatusLine: View {
    let listing: Components.Schemas.ListingStatusSummary

    var body: some View {
        let tone = StatusTone(listing.statusDisplay.tone)
        Label {
            let name = Text("\(Formatting.marketplaceName(listing.marketplace.id)):")
                .foregroundStyle(Palette.textSecondary)
            let status = Text(listing.statusDisplay.label).foregroundStyle(tone.color)
            Text("\(name) \(status)")
        } icon: {
            Image(systemName: tone.systemImage)
                .foregroundStyle(tone.color)
                .imageScale(.small)
        }
        .font(Typography.footnote)
        .labelStyle(StatusLineLabelStyle())
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// An icon and text with a tight gap, the icon on the first line of wrapped text.
private struct StatusLineLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.xxs) {
            configuration.icon
            configuration.title
        }
    }
}

/// "eBay" and the listing's status pill, exactly as the server words it.
struct MarketplaceBadge: View {
    let listing: Components.Schemas.ListingStatusSummary

    var body: some View {
        HStack(spacing: Spacing.xxs) {
            Text(Formatting.marketplaceName(listing.marketplace.id))
                .font(Typography.label)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize()
            StatusBadge(listing.statusDisplay.label, tone: StatusTone(listing.statusDisplay.tone))
        }
        .accessibilityElement(children: .combine)
    }
}

extension ItemSummary {
    /// A listing whose newest change failed or waits for the seller.
    var needsYou: Bool {
        listings.contains { listing in
            switch listing.statusDisplay.tone.value1 {
            case .failed, .actionNeeded: true
            default: false
            }
        }
    }

    /// What an item on no marketplace says instead of its listings; nothing for one given back,
    /// which is not waiting to be listed.
    var noListingsNote: String? {
        guard !isReturned else { return nil }
        return switch status.value1 {
        case .ready: "Not listed anywhere yet"
        case .draft: "Review it, then list it"
        default: nil
        }
    }
}

/// "Needs you" on an item whose listing failed (red) or waits for the seller (amber).
private struct NeedsYouBadge: View {
    let item: ItemSummary

    var body: some View {
        let failed = item.listings.contains { $0.statusDisplay.tone.value1 == .failed }
        StatusBadge("Needs you", tone: failed ? .failed : .actionNeeded)
            .accessibilityIdentifier("inventory.needsYou.\(item.sku)")
    }
}

/// The check on a chosen item while selecting; an empty circle on one not chosen.
private struct SelectionMark: View {
    let isSelected: Bool

    var body: some View {
        Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
            .font(Typography.title3)
            .foregroundStyle(isSelected ? Palette.brand.color : Palette.onMedia.color)
            .background(Circle().fill(isSelected ? Palette.onBrand.color : Palette.scrim.color.opacity(0.35)))
            .accessibilityHidden(true)
    }
}

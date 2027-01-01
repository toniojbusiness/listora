import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// The To pull list: the server's one line, then each bin's items in the server's order.
struct PullListSection: View {
    let list: PullList
    /// Opens an item's own screen; nil shows the rows without a way in.
    var open: (@MainActor (String) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("To pull", subtitle: list.summary)
                .accessibilityIdentifier("pull.summary")
            ForEach(list.bins, id: \.title) { bin in
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                        Label(bin.title, systemImage: bin.code == nil ? "tray" : "archivebox")
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                        if let label = bin.label {
                            Text(label)
                                .font(Typography.subheadline)
                                .foregroundStyle(Palette.textSecondary)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("pull.bin.\(bin.code ?? "none")")
                    ForEach(bin.items, id: \.item.itemId) { entry in
                        OpensItem(itemID: entry.item.itemId, open: open) {
                            PullRow(entry: entry)
                        }
                        .accessibilityIdentifier("pull.row.\(entry.item.sku)")
                    }
                }
                .cardStyle(.ruled)
            }
        }
    }
}

/// The Pulled list: every item that is off the shelf for an order not packed yet, the one pulled
/// last first, each with "Put it back". The line over it and the order are the server's.
struct PulledListSection: View {
    let list: PullList
    /// The item whose "Put it back" is on its way.
    let puttingBack: String?
    /// A "Put it back" is on its way: no second one starts meanwhile.
    let isBusy: Bool
    /// Opens an item's own screen; nil shows the rows without a way in.
    var open: (@MainActor (String) -> Void)?
    let onPutBack: @MainActor (PullEntry) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("Pulled", subtitle: list.pulledSummary)
                .accessibilityIdentifier("pull.pulled.summary")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                ForEach(list.pulledItems, id: \.item.itemId) { entry in
                    VStack(alignment: .leading, spacing: Spacing.xs) {
                        OpensItem(itemID: entry.item.itemId, open: open) {
                            PullRow(entry: entry)
                        }
                        .accessibilityIdentifier("pull.pulled.row.\(entry.item.sku)")
                        Button { onPutBack(entry) } label: {
                            Label(
                                puttingBack == entry.item.itemId ? "Putting it back..." : "Put it back",
                                systemImage: "arrow.uturn.backward",
                            )
                        }
                        .buttonStyle(ListoraButtonStyle(.secondary, size: .compact))
                        .disabled(isBusy)
                        .accessibilityLabel(
                            "Put it back: \(entry.item.clientCode ?? entry.item.title ?? entry.item.description)",
                        )
                        .accessibilityIdentifier("pull.pulled.putBack.\(entry.item.sku)")
                    }
                }
            }
            .cardStyle(.ruled)
        }
    }
}

/// What it wraps opens the item's own screen with a tap, and says so with a chevron; with no
/// way in (`open` nil) it shows as it is.
struct OpensItem<Content: View>: View {
    let itemID: String
    let open: (@MainActor (String) -> Void)?
    @ViewBuilder let content: Content

    var body: some View {
        if let open {
            Button { open(itemID) } label: {
                HStack(spacing: Spacing.xs) {
                    content
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.forward")
                        .font(Typography.smallEmphasis)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the item")
        } else {
            content
                .accessibilityElement(children: .combine)
        }
    }
}

/// One sold item of an order to pack: its photo, its code, its name, and the day it sold.
private struct PullRow: View {
    let entry: PullEntry

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            ItemPhoto(url: entry.item.thumbnailUrl, side: 56)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                if let code = entry.item.clientCode {
                    Text(code)
                        .font(Typography.sku)
                        .foregroundStyle(Palette.textSecondary)
                }
                Text(entry.item.title ?? entry.item.description)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                Text(soldLine)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "Sold on Depop on Dec 15", and for an order of several items how far it is pulled, with
    /// the server's two numbers.
    private var soldLine: String {
        entry.orderItems > 1
            ? "\(entry.sold). \(entry.orderPulled) of \(entry.orderItems) items of its order pulled."
            : entry.sold
    }
}

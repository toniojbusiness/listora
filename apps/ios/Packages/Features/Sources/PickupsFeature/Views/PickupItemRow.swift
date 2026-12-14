import DesignSystem
import SwiftUI

/// What a row offers besides opening its item.
enum PickupItemAction: Equatable {
    /// "Returned": the item goes back to its client.
    case giveBack
    /// "Take down": try again to end the listings of an item already given back.
    case takeDown

    var title: String {
        switch self {
        case .giveBack: "Returned"
        case .takeDown: "Take down"
        }
    }

    var identifier: String {
        switch self {
        case .giveBack: "returned"
        case .takeDown: "takeDown"
        }
    }
}

/// One item on the clock: its photo, name, code, and price, its days left as a bright tag, its
/// client where the list mixes clients, and the row's one action. Tapping the item opens its
/// screen.
struct PickupItemRow: View {
    let item: PickupItemContent
    /// True where the list holds several clients' items, so each row says whose it is.
    let showsClient: Bool
    let action: PickupItemAction?
    let isBusy: Bool
    let destination: @MainActor (String) -> AnyView
    let onAction: @MainActor (PickupItemContent) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            NavigationLink {
                destination(item.id)
            } label: {
                summary
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("pickups.item.\(item.sku)")
            if let action {
                Button(action.title) { onAction(item) }
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .loading(isBusy)
                    .accessibilityIdentifier("pickups.\(action.identifier).\(item.sku)")
            }
        }
        .cardStyle(.flat)
    }

    private var summary: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            RemoteImage(url: item.thumbnailURL) {
                Image(systemName: "tshirt")
                    .font(Typography.title3)
                    .foregroundStyle(Palette.textSecondary)
            }
            .frame(width: StampMark.side, height: StampMark.side)
            .background(Palette.surfaceSecondary.color)
            .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(item.name)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                Text(item.subtitle)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xxs) {
                    BrightTag(item.daysLeft.label, systemImage: item.daysLeft.systemImage, style: item.daysLeft.style)
                    if showsClient {
                        BrightTag(item.client.label, style: .client(item.client.color))
                    }
                    if let stillUp = item.stillUp {
                        StatusBadge(stillUp, tone: .actionNeeded)
                    }
                }
                .padding(.top, Spacing.xxs)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

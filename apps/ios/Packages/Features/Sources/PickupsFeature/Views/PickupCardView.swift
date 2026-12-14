import Core
import DesignSystem
import SwiftUI

extension ClientReference {
    /// The client's color in the design system; one this build does not know falls back to the
    /// suggestion for the client's number.
    var color: ClientColor {
        ClientColor.named(colorName, clientNumber: number)
    }
}

/// One pickup: the day the bag was collected, its days left as a bright tag, "finish listing by"
/// and "goes back on", and its items in a line. A pickup whose items all sold or went back
/// reads quieter.
struct PickupCardView: View {
    let pickup: PickupCardContent
    /// True where the list holds several clients' pickups, so each card says whose it is.
    let showsClient: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
                if showsClient {
                    ClientMark(pickup.client.color, letters: pickup.client.codeLetters, size: .row)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(pickup.title)
                        .font(Typography.headline)
                        .foregroundStyle(pickup.isOpen ? Palette.textPrimary : Palette.textSecondary)
                    if showsClient {
                        Text(pickup.client.label)
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.textSecondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityHidden(true)
            }
            if pickup.isOpen {
                FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xs) {
                    BrightTag(
                        pickup.daysLeft.label,
                        systemImage: pickup.daysLeft.systemImage,
                        style: pickup.daysLeft.style,
                    )
                    if pickup.listingOverdue {
                        StatusBadge(pickup.finishListingBy, tone: .actionNeeded)
                    } else {
                        Chip(pickup.finishListingBy, systemImage: "calendar")
                    }
                    Chip(pickup.goesBackOn, systemImage: "arrow.uturn.backward")
                }
            }
            Text(pickup.tally)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .cardStyle(pickup.isOpen ? .elevated : .flat)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("pickups.pickup.\(pickup.id)")
    }
}

import Core
import DesignSystem
import SwiftUI

extension ListingOwner {
    /// Whose the items being shot or checked are, in one line with the client's name: "Client 1 ·
    /// Jane Roe", or "My own".
    var shootingTitle: String {
        guard let client else { return "My own" }
        return ItemName.line(client.label, client.name)
    }

    /// The line under ``shootingTitle``: "JR · Picked up Dec 12", or what the seller's own items
    /// go without.
    func shootingDetail(now: Date = Date()) -> String {
        guard let client else { return "No code, no 90-day clock" }
        return ItemName.line(client.codeLetters, pickup?.title(now: now) ?? "No pickup")
    }

    /// How VoiceOver says whose the items are: "Listing for Client 1, Jane Roe".
    var shootingLabel: String {
        guard let client else { return "Listing for My own" }
        return "Listing for \(client.label), \(client.name)"
    }
}

/// Whose bag is being shot, over the viewfinder the whole time the camera is open: the client's
/// number and name on their color, or "My own", so a bag is never filed under the wrong client
/// (docs/features/batch.md, "Listing for"). Its words stay on one line; a long name is cut short
/// after the client's number.
struct OwnerCameraBanner: View {
    let owner: ListingOwner

    var body: some View {
        HStack(spacing: Spacing.xs) {
            if owner.isOwn {
                Image(systemName: "person.fill")
                    .accessibilityHidden(true)
            }
            Text(owner.shootingTitle)
                .lineLimit(1)
                .truncationMode(.tail)
        }
        .font(Typography.headline)
        .foregroundStyle(owner.client?.color.tokens.onFill ?? Palette.onMedia)
        .padding(.horizontal, Spacing.md)
        .frame(minHeight: 36)
        .background(background, in: Capsule())
        .overlay {
            // Holds the color's edge against a viewfinder of the same shade.
            Capsule().strokeBorder(Palette.onMedia.color.opacity(0.7), lineWidth: 1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(owner.shootingLabel)
        .accessibilityIdentifier("camera.owner")
    }

    private var background: AnyShapeStyle {
        if let client = owner.client {
            AnyShapeStyle(client.color.tokens.fill)
        } else {
            AnyShapeStyle(Palette.scrim.color.opacity(0.55))
        }
    }
}

/// Whose a bag is, pinned at the top of its screens so it shows however far the seller scrolls:
/// the owner's mark, "Client 1 · Jane Roe" and the pickup, a band in the client's color under it,
/// and Change while the bag's owner can still be said on this iPhone.
struct OwnerStrip: View {
    let owner: ListingOwner
    /// Opens the choice; nil once the bag's items are in Listora, where they are moved instead.
    var onChange: (@MainActor () -> Void)?

    var body: some View {
        HStack(spacing: Spacing.sm) {
            HStack(spacing: Spacing.sm) {
                OwnerMark(owner: owner)
                VStack(alignment: .leading, spacing: 2) {
                    Text(owner.shootingTitle)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                    Text(owner.shootingDetail())
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                }
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("listingFor.owner")
            if let onChange {
                Button("Change", action: onChange)
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .fixedSize()
                    .accessibilityIdentifier("listingFor.change")
            }
        }
        .padding(.horizontal, Spacing.md)
        .padding(.vertical, Spacing.xs)
        .frame(maxWidth: Layout.readableWidth)
        .frame(maxWidth: .infinity)
        .background(.bar)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(owner.client?.color.tokens.fill ?? Palette.separator)
                .frame(height: owner.isOwn ? 1 / 3 : 3)
                .accessibilityHidden(true)
        }
    }
}

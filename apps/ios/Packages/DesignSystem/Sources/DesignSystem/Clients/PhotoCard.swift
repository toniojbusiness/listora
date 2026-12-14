import SwiftUI

/// A large photo card, the unit of a photo wall (``PhotoCardWall``): the item's photo edge to
/// edge at the top, a stripe of its client's color under it, then the title and the item's bright
/// tags (``BrightTag``), which wrap. The photo keeps `aspectRatio` (its width over its height),
/// so cards of different photos have different heights and the wall reads like a pinboard.
/// VoiceOver reads the card as one element: the title, then each tag.
public struct PhotoCard<Photo: View, Tags: View>: View {
    private let title: String
    private let aspectRatio: CGFloat
    private let clientColor: ClientColor?
    private let photo: Photo
    private let tags: Tags
    @Environment(\.colorScheme) private var colorScheme

    /// `photo` fills its frame (a ``RemoteImage``); `clientColor` is nil for an item that belongs
    /// to no client. Aspect ratios outside 1:2 to 2:1 are held to that range, so one odd photo
    /// cannot take over a column.
    public init(
        title: String,
        aspectRatio: CGFloat = PhotoWall.defaultPhotoAspectRatio,
        clientColor: ClientColor? = nil,
        @ViewBuilder photo: () -> Photo,
        @ViewBuilder tags: () -> Tags,
    ) {
        self.title = title
        self.aspectRatio = min(max(aspectRatio, 0.5), 2)
        self.clientColor = clientColor
        self.photo = photo()
        self.tags = tags()
    }

    private static var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radius.large, style: .continuous)
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Palette.surfaceSecondary.color
                .aspectRatio(aspectRatio, contentMode: .fit)
                .overlay { photo }
                .clipped()
                .accessibilityHidden(true)
            if let clientColor {
                Rectangle()
                    .fill(clientColor.tokens.fill)
                    .frame(height: 4)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: Spacing.xs) {
                Text(title)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                FlowLayout(spacing: Spacing.xxs + 2, lineSpacing: Spacing.xxs + 2) {
                    tags
                }
            }
            .padding(Spacing.sm)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Palette.surface)
        .clipShape(Self.shape)
        .overlay {
            // Dark mode's shadows barely show, so a hairline carries the card, as on every card.
            if CardModifier.hasBorder(.elevated, in: colorScheme) {
                Self.shape.strokeBorder(Palette.separator.color.opacity(0.7), lineWidth: 1)
            }
        }
        .elevation(.low)
        .contentShape(Self.shape)
        .accessibilityElement(children: .combine)
    }
}

#Preview {
    PhotoCard(title: "Wool blend coat, camel", clientColor: .magenta) {
        Palette.brandSoft.color
    } tags: {
        BrightTag("JR044", style: .client(.magenta))
        BrightTag("$48", style: .ink)
        BrightTag("62 days left", systemImage: "clock", style: .plain)
    }
    .frame(width: 220)
    .padding()
    .background(Palette.background)
}

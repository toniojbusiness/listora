import SwiftUI

/// A bright tag on a photo card: one short fact about the item in bold on a solid color, such as
/// its code, its price, the days it has left, or "Sold". Solid and pill-shaped where a
/// ``StatusBadge`` is soft and square, so a wall of cards reads at a glance; the words carry the
/// meaning and the color only groups them. Not a control, and never cut short.
public struct BrightTag: View {
    /// What colors the tag.
    public enum Style: Equatable, Sendable {
        /// The client's own color: the item's code, the client's label.
        case client(ClientColor)
        /// A status tone at full strength: `success` only for what is confirmed (Sold), as
        /// everywhere (``StatusTone``).
        case tone(StatusTone)
        /// Ink on paper, reversed: the price.
        case ink
        /// Quiet, on the card's own surface: a fact that should not shout.
        case plain
    }

    private let text: String
    private let systemImage: String?
    private let style: Style

    public init(_ text: String, systemImage: String? = nil, style: Style) {
        self.text = text
        self.systemImage = systemImage
        self.style = style
    }

    /// The tag's fill and the label on it, the pair `ClientColorTests` holds to 4.5:1.
    nonisolated static func colors(for style: Style) -> (fill: ColorToken, label: ColorToken) {
        switch style {
        case let .client(color): (color.tokens.fill, color.tokens.onFill)
        // A tone's strong color is dark in light mode and light in dark mode, as the surface is
        // the other way around, so the surface is the label that reads on it in both.
        case let .tone(tone): (tone.color, Palette.surface)
        case .ink: (Palette.textPrimary, Palette.surface)
        case .plain: (Palette.surfaceSecondary, Palette.textPrimary)
        }
    }

    public var body: some View {
        let colors = Self.colors(for: style)
        HStack(spacing: Spacing.xxs) {
            if let systemImage {
                Image(systemName: systemImage).imageScale(.small)
            }
            Text(text)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(Typography.smallEmphasis)
        .foregroundStyle(colors.label)
        .padding(.horizontal, Spacing.xs + 2)
        .padding(.vertical, Spacing.xxs)
        .background(colors.fill, in: Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
    }
}

#Preview {
    FlowLayout {
        BrightTag("JR044", style: .client(.magenta))
        BrightTag("$48", style: .ink)
        BrightTag("62 days left", systemImage: "clock", style: .plain)
        BrightTag("12 days left", systemImage: "clock", style: .tone(.actionNeeded))
        BrightTag("Sold", systemImage: "checkmark", style: .tone(.success))
    }
    .padding()
    .background(Palette.surface)
}

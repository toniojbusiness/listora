import SwiftUI

/// The color a seller gives a client, which marks that client's items everywhere: the code tag on
/// a photo card, the stripe under the photo, the dot beside "Client 1" in the side list. Ten bold
/// shades, named rather than picked freely, so every one is known to read in light and dark mode
/// (``Palette/client(_:)``, `ClientColorTests`). A client's record keeps the name (`rawValue`), never
/// a color value, so another app of Listora's shows the same client in its own rendering of the
/// same name. The names are the contract's (`KnownClientColor`), which is an open set: a name this
/// build does not know is not an error (``named(_:clientNumber:)``).
///
/// The color is never the only mark: a client's rows and tags always carry their number or code
/// in words too.
public enum ClientColor: String, CaseIterable, Identifiable, Sendable {
    case coral
    case tangerine
    case sunflower
    case lime
    case emerald
    case teal
    case sky
    case cobalt
    case violet
    case magenta

    public var id: Self {
        self
    }

    /// The name a seller reads in the color picker.
    public var title: String {
        rawValue.prefix(1).uppercased() + rawValue.dropFirst()
    }

    /// The color's four tokens.
    public var tokens: ClientColorTokens {
        Palette.client(self)
    }

    /// The order new clients are offered colors in: neighbors on the wheel are kept apart, so the
    /// first few clients look as different from each other as the set allows.
    public static let suggestionOrder: [ClientColor] = [
        .magenta, .teal, .tangerine, .cobalt, .lime, .violet, .coral, .sky, .sunflower, .emerald,
    ]

    /// The color suggested for a client by its number (1, 2, ...): the next one in
    /// ``suggestionOrder``, starting over after the tenth.
    public static func suggested(forClientNumber number: Int) -> ClientColor {
        let count = suggestionOrder.count
        return suggestionOrder[((number - 1) % count + count) % count]
    }

    /// The color a client's record names. A name this build does not know (a shade added later,
    /// or none saved yet) falls back to the suggestion for the client's number, so a client is
    /// never without a color.
    public static func named(_ name: String?, clientNumber: Int) -> ClientColor {
        name.flatMap(ClientColor.init(rawValue:)) ?? suggested(forClientNumber: clientNumber)
    }
}

/// A client's color as a mark: a filled dot beside the client's name, or (with letters) a round
/// monogram of their code letters on the color. `nil` is the neutral mark of a view that belongs
/// to no one client ("Everyone", "My own"). Decorative: the row it sits in names the client.
public struct ClientMark: View {
    public enum Size: Sendable {
        /// 12 points: beside a line of text.
        case dot
        /// 28 points: a row's leading mark, with room for two or three code letters; four are
        /// drawn smaller to fit.
        case row
        /// 44 points: the head of a client's page.
        case large

        var side: CGFloat {
            switch self {
            case .dot: 12
            case .row: 28
            case .large: 44
            }
        }

        var font: Font {
            switch self {
            case .dot, .row: Typography.label
            case .large: Typography.headline
            }
        }
    }

    private let color: ClientColor?
    private let letters: String?
    private let systemImage: String?
    private let size: Size
    @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

    /// `letters`: the client's code letters ("JR"), shown from `row` size up. `systemImage` takes
    /// their place on a view that has none (all clients together, the seller's own items).
    public init(_ color: ClientColor?, letters: String? = nil, systemImage: String? = nil, size: Size = .dot) {
        self.color = color
        self.letters = letters
        self.systemImage = systemImage
        self.size = size
    }

    public var body: some View {
        let side = size.side * min(max(scale, 1), 1.4)
        Circle()
            .fill(color?.tokens.fill ?? Palette.surfaceSecondary)
            .frame(width: side, height: side)
            .overlay {
                if size != .dot {
                    label
                        .font(size.font)
                        .foregroundStyle(color?.tokens.onFill ?? Palette.textSecondary)
                        // Code letters are two to four: four wide ones ("WNOB") shrink to fit
                        // rather than being cut short ("WN...").
                        .minimumScaleFactor(0.4)
                        .allowsTightening(true)
                        .lineLimit(1)
                        .padding(.horizontal, 2)
                }
            }
            .overlay {
                // The neutral mark has no fill of its own to stand out by.
                if color == nil {
                    Circle().strokeBorder(Palette.textSecondary.color.opacity(0.55), lineWidth: 1)
                }
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var label: some View {
        if let systemImage {
            Image(systemName: systemImage).imageScale(.small)
        } else if let letters {
            Text(letters)
        }
    }
}

/// One color in a client's color picker: the shade as a round swatch with its name under it,
/// ringed and checked when it is the client's. At least ``Layout/minimumTapTarget`` in both
/// directions, with the selected trait for VoiceOver and a selection haptic.
public struct ClientColorSwatch: View {
    private let color: ClientColor
    private let isSelected: Bool
    private let action: @MainActor () -> Void

    public init(_ color: ClientColor, isSelected: Bool, action: @escaping @MainActor () -> Void) {
        self.color = color
        self.isSelected = isSelected
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            VStack(spacing: Spacing.xxs) {
                Circle()
                    .fill(color.tokens.fill)
                    .frame(width: 36, height: 36)
                    .overlay {
                        if isSelected {
                            Image(systemName: "checkmark")
                                .font(Typography.label)
                                .foregroundStyle(color.tokens.onFill)
                        }
                    }
                    .padding(4)
                    .overlay {
                        Circle().strokeBorder(isSelected ? color.tokens.ink.color : .clear, lineWidth: 2)
                    }
                Text(color.title)
                    .font(Typography.caption)
                    .foregroundStyle(isSelected ? Palette.textPrimary : Palette.textSecondary)
                    .lineLimit(1)
            }
            .frame(minWidth: Layout.minimumTapTarget, minHeight: Layout.minimumTapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(color.title)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .sensoryFeedback(.selection, trigger: isSelected) { _, selected in selected }
    }
}

#Preview {
    VStack(alignment: .leading, spacing: Spacing.md) {
        FlowLayout {
            ForEach(ClientColor.allCases) { color in
                ClientColorSwatch(color, isSelected: color == .teal) {}
            }
        }
        HStack(spacing: Spacing.sm) {
            ClientMark(.magenta)
            ClientMark(.cobalt, letters: "JR", size: .row)
            ClientMark(nil, systemImage: "person.2", size: .row)
            ClientMark(.lime, letters: "MLA", size: .large)
        }
    }
    .padding()
    .background(Palette.background)
}

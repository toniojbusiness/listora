import SwiftUI
import Testing
import UIKit
@testable import DesignSystem

/// The client colors: bold, but a fixed set that reads in both modes (docs/features/design.md,
/// "Client colors").
struct ClientColorTests {
    /// WCAG AA for normal-size text, and for graphics that carry meaning (1.4.11).
    private static let minimumTextContrast = 4.5
    private static let minimumGraphicContrast = 3.0

    private static let backgrounds: [(String, ColorToken)] = [
        ("background", Palette.background),
        ("surface", Palette.surface),
        ("surfaceSecondary", Palette.surfaceSecondary),
    ]

    private func expectContrast(
        _ foreground: ColorToken,
        on background: ColorToken,
        atLeast minimum: Double,
        _ description: String,
    ) {
        let light = foreground.light.contrastRatio(with: background.light)
        let dark = foreground.dark.contrastRatio(with: background.dark)
        #expect(light >= minimum, "\(description) (light) is \(light):1")
        #expect(dark >= minimum, "\(description) (dark) is \(dark):1")
    }

    @Test
    func `the ten client colors have the names a client's record keeps`() {
        // The names of the contract's KnownClientColor, which the server stores and every app
        // of Listora's reads: renaming one here would lose that color on every client who has it.
        #expect(ClientColor.allCases.map(\.rawValue) == [
            "coral", "tangerine", "sunflower", "lime", "emerald", "teal", "sky", "cobalt", "violet", "magenta",
        ])
        #expect(ClientColor.sunflower.title == "Sunflower")
        #expect(ClientColor.magenta.title == "Magenta")
    }

    @Test(arguments: ClientColor.allCases)
    func `a tag's label is readable on the client's color in light and dark mode`(color: ClientColor) {
        expectContrast(color.tokens.onFill, on: color.tokens.fill, atLeast: Self.minimumTextContrast, "\(color) label")
    }

    @Test(arguments: ClientColor.allCases)
    func `a client's color stands out on every background, like any meaningful graphic`(color: ClientColor) {
        for (name, background) in Self.backgrounds {
            expectContrast(
                color.tokens.fill,
                on: background,
                atLeast: Self.minimumGraphicContrast,
                "\(color) on \(name)",
            )
        }
    }

    @Test(arguments: ClientColor.allCases)
    func `text in a client's color is readable on every background and on its soft color`(color: ClientColor) {
        let tokens = color.tokens
        for (name, background) in Self.backgrounds {
            expectContrast(tokens.ink, on: background, atLeast: Self.minimumTextContrast, "\(color) ink on \(name)")
        }
        expectContrast(tokens.ink, on: tokens.soft, atLeast: Self.minimumTextContrast, "\(color) ink on its soft")
        expectContrast(Palette.textPrimary, on: tokens.soft, atLeast: Self.minimumTextContrast, "text on \(color) soft")
    }

    @Test(arguments: ClientColor.allCases)
    func `every client color changes between light and dark mode`(color: ClientColor) {
        let tokens = color.tokens
        for (name, token) in [
            ("fill", tokens.fill),
            ("onFill", tokens.onFill),
            ("soft", tokens.soft),
            ("ink", tokens.ink),
        ] {
            #expect(token.light != token.dark, "\(color) \(name) is the same in light and dark mode")
        }
    }

    @Test
    func `the client colors look different from each other`() {
        let fills = ClientColor.allCases.map(\.tokens.fill)
        #expect(Set(fills.map { "\($0.light)" }).count == fills.count, "light")
        #expect(Set(fills.map { "\($0.dark)" }).count == fills.count, "dark")
        // No two are closer than a just-distinguishable step apart in any mode.
        for (index, first) in ClientColor.allCases.enumerated() {
            for second in ClientColor.allCases.dropFirst(index + 1) {
                for (mode, lhs, rhs) in [
                    ("light", first.tokens.fill.light, second.tokens.fill.light),
                    ("dark", first.tokens.fill.dark, second.tokens.fill.dark),
                ] {
                    let distance = abs(lhs.red - rhs.red) + abs(lhs.green - rhs.green) + abs(lhs.blue - rhs.blue)
                    #expect(distance > 0.25, "\(first) and \(second) are too alike (\(mode)): \(distance)")
                }
            }
        }
    }

    @Test
    func `new clients are offered every color once before one repeats, and the first ones far apart`() {
        let firstTen = (1 ... 10).map(ClientColor.suggested(forClientNumber:))
        #expect(Set(firstTen).count == 10)
        #expect(firstTen == ClientColor.suggestionOrder)
        #expect(ClientColor.suggested(forClientNumber: 11) == ClientColor.suggested(forClientNumber: 1))
        #expect(ClientColor.suggested(forClientNumber: 0) == ClientColor.suggestionOrder.last)
    }

    @Test
    func `a client's saved color name is used, and an unknown or missing one falls back to the suggestion`() {
        #expect(ClientColor.named("teal", clientNumber: 1) == .teal)
        #expect(ClientColor.named("sunflower", clientNumber: 1) == .sunflower)
        #expect(ClientColor.named(nil, clientNumber: 3) == ClientColor.suggested(forClientNumber: 3))
        // The contract's color names are an open set: a shade added later, an old name, or a
        // name in another case never fails, and the client still gets a color of their own.
        for unknown in ["chartreuse", "marigold", "Teal", "", "#FF0000"] {
            for number in [1, 2, 7, 12] {
                #expect(
                    ClientColor.named(unknown, clientNumber: number) == ClientColor.suggested(forClientNumber: number),
                    "\(unknown) for client \(number)",
                )
            }
        }
        #expect(ClientColor(rawValue: "chartreuse") == nil)
    }

    @Test
    func `every bright tag's label is readable on its fill`() {
        let styles: [BrightTag.Style] = ClientColor.allCases.map { .client($0) }
            + StatusTone.allCases.map { .tone($0) } + [.ink, .plain]
        for style in styles {
            let colors = BrightTag.colors(for: style)
            expectContrast(colors.label, on: colors.fill, atLeast: Self.minimumTextContrast, "\(style) tag")
        }
    }
}

/// The photo wall's arithmetic, and its parts laid out as UIKit would on an iPhone and an iPad.
@MainActor
struct PhotoWallTests {
    private func size(of view: some View, width: CGFloat, typeSize: DynamicTypeSize = .large) -> CGSize {
        let host = UIHostingController(rootView: view.environment(\.dynamicTypeSize, typeSize))
        return host.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
    }

    @Test
    func `a wall has two columns on an iPhone and more as the window widens, never fewer than one`() {
        // The widths left inside a 16-point margin: the iPhone 17e and 17 Pro Max, an 11-inch
        // iPad beside the sidebar in portrait and landscape, a 13-inch iPad in landscape.
        #expect(PhotoWall.columnCount(width: 343) == 2)
        #expect(PhotoWall.columnCount(width: 408) == 2)
        #expect(PhotoWall.columnCount(width: 522) == 2)
        #expect(PhotoWall.columnCount(width: 882) == 3)
        #expect(PhotoWall.columnCount(width: 1054) == 4)
        // An iPad's slide-over still has two; a window narrower than two small cards has one.
        #expect(PhotoWall.columnCount(width: 288) == 2)
        #expect(PhotoWall.columnCount(width: 200) == 1)
        #expect(PhotoWall.columnCount(width: 0) == 1)
    }

    @Test
    func `at accessibility text sizes the columns are twice as wide, so an iPhone's wall is one column`() {
        #expect(PhotoWall.columnCount(width: 343, scale: 2) == 1)
        #expect(PhotoWall.columnCount(width: 408, scale: 2) == 1)
        #expect(PhotoWall.columnCount(width: 522, scale: 2) == 1)
        #expect(PhotoWall.columnCount(width: 882, scale: 2) == 2)
    }

    @Test
    func `cards are dealt to the shortest column, so the columns end about level and keep their order`() {
        #expect(PhotoWall.distribute(heights: [1, 1, 1, 1], columns: 2) == [[0, 2], [1, 3]])
        // A tall first card: the next two both go beside it.
        #expect(PhotoWall.distribute(heights: [3, 1, 1, 1], columns: 2) == [[0], [1, 2, 3]])
        // The fourth card goes to the leftmost of the two short columns, which leaves the third
        // column the shortest for the fifth.
        #expect(PhotoWall.distribute(heights: [2, 1, 1, 2, 1], columns: 3) == [[0], [1, 3], [2, 4]])
        #expect(PhotoWall.distribute(heights: [], columns: 3) == [[], [], []])
        #expect(PhotoWall.distribute(heights: [1, 2], columns: 0) == [[0, 1]])
        let dealt = PhotoWall.distribute(heights: (0 ..< 40).map { CGFloat(1 + $0 % 3) }, columns: 4)
        #expect(dealt.flatMap(\.self).sorted() == Array(0 ..< 40), "every card is on the wall once")
        for column in dealt {
            #expect(column == column.sorted())
        }
    }

    @Test
    func `a photo card fills its column and grows with its photo and with the text size`() {
        func card(aspectRatio: CGFloat) -> some View {
            PhotoCard(title: "Wool blend coat, camel, with a belt", aspectRatio: aspectRatio, clientColor: .teal) {
                Palette.brandSoft.color
            } tags: {
                BrightTag("JR044", style: .client(.teal))
                BrightTag("$48", style: .ink)
                BrightTag("62 days left", systemImage: "clock", style: .plain)
            }
        }
        for width: CGFloat in [163, 253] {
            let portrait = size(of: card(aspectRatio: 0.8), width: width)
            let square = size(of: card(aspectRatio: 1), width: width)
            #expect(portrait.width <= width)
            #expect(portrait.height > width / 0.8, "the photo keeps its shape: \(portrait)")
            #expect(portrait.height > square.height)
            let large = size(of: card(aspectRatio: 0.8), width: width, typeSize: .accessibility5)
            #expect(large.width <= width, "overflows at the largest text size: \(large)")
            #expect(large.height > portrait.height)
        }
        // A photo of an odd shape cannot take over a column.
        #expect(size(of: card(aspectRatio: 0.1), width: 168).height == size(of: card(aspectRatio: 0.5), width: 168)
            .height)
    }

    @Test
    func `a bright tag shows its whole text, on more lines when it has to`() {
        let short = size(of: BrightTag("Sold", style: .tone(.success)), width: 168, typeSize: .accessibility5)
        let long = size(
            of: BrightTag("Goes back to the client in 12 days", systemImage: "clock", style: .tone(.actionNeeded)),
            width: 168,
            typeSize: .accessibility5,
        )
        // To the pixel: a measured size is rounded up to the screen's grid, a third of a point
        // on an iPhone.
        #expect(long.width <= 168.5)
        #expect(long.height > short.height * 1.8, "the tag was cut short: \(long)")
    }

    @Test
    func `a color swatch meets the tap target, and a client's mark keeps its size`() {
        for typeSize in [DynamicTypeSize.large, .accessibility5] {
            let swatch = size(of: ClientColorSwatch(.sunflower, isSelected: true) {}, width: 390, typeSize: typeSize)
            #expect(swatch.width >= Layout.minimumTapTarget)
            #expect(swatch.height >= Layout.minimumTapTarget)
        }
        #expect(size(of: ClientMark(.cobalt), width: 390) == CGSize(width: 12, height: 12))
        #expect(size(of: ClientMark(.cobalt, letters: "JR", size: .row), width: 390) == CGSize(width: 28, height: 28))
        #expect(size(of: ClientMark(nil, systemImage: "person.2", size: .row), width: 390).width == 28)
    }
}

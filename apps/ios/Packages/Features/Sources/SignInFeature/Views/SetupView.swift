import DesignSystem
import SwiftUI

/// The first screen of a build that has not found its server yet (docs/features/server-discovery.md):
/// Listora is being set up, in calm words, with a button to look again. It is never an error; the
/// screen also looks by itself every two minutes and gives way to the sign-in as soon as the
/// server is found.
struct SetupView: View {
    let model: SignInModel
    @Environment(\.dynamicTypeSize) private var typeSize

    /// How often the screen looks by itself.
    private static let lookEvery = Duration.seconds(120)

    var body: some View {
        ScrollView {
            VStack(spacing: Spacing.xl) {
                Wordmark(size: typeSize.isAccessibilitySize ? 40 : 60)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("setup.wordmark")
                VStack(spacing: Spacing.sm) {
                    Text("Listora is being set up.")
                        .font(Typography.title)
                        .foregroundStyle(Palette.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("setup.title")
                    Text(model.stillSettingUp ? "Not ready yet. Check again in a little while." : "Check again soon.")
                        .font(Typography.body)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityIdentifier("setup.message")
                }
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.lg)
            .padding(.top, typeSize.isAccessibilitySize ? Spacing.md : Spacing.xxl)
            .padding(.bottom, Spacing.xl)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .bottomActionBar {
            Button("Check again") {
                Task { await model.checkAgain() }
            }
            .buttonStyle(.listoraPrimary)
            .loading(model.isWorking)
            .accessibilityIdentifier("setup.checkAgain")
        }
        .tint(Palette.brand.color)
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.lookEvery)
                await model.checkQuietly()
            }
        }
    }
}

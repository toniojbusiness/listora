import DesignSystem
import SwiftUI

/// "Fees and shipping  -$10.00": a label and its amount, with an optional note under the amount.
struct AmountRow: View {
    enum Weight {
        /// A part of a sum.
        case regular
        /// The sum, or the amount the card is about.
        case total
    }

    let label: String
    let amount: String
    var weight: Weight = .regular
    var note: String?
    var amountColor: ColorToken = Palette.textPrimary
    var identifier: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
            Text(label)
                .font(weight == .total ? Typography.headline : Typography.subheadline)
                .foregroundStyle(weight == .total ? Palette.textPrimary : Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.sm)
            VStack(alignment: .trailing, spacing: 2) {
                Text(amount)
                    .font(weight == .total ? Typography.price : Typography.emphasis)
                    .foregroundStyle(amountColor)
                    .fixedSize()
                if let note {
                    Text(note)
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier ?? "")
    }
}

/// The month a screen shows, with a step to the month before and after: "‹ November 2026 ›".
/// It never steps past the month that contains today.
struct MonthStepper: View {
    let title: String
    let canStepForward: Bool
    let step: @MainActor (Int) -> Void

    var body: some View {
        HStack(spacing: Spacing.sm) {
            Button {
                step(-1)
            } label: {
                Image(systemName: "chevron.left")
                    .frame(width: Layout.minimumTapTarget, height: Layout.minimumTapTarget)
            }
            .accessibilityLabel("Previous month")
            .accessibilityIdentifier("money.month.previous")
            Text(title)
                .font(Typography.title3)
                .foregroundStyle(Palette.textPrimary)
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("money.month")
            Button {
                step(1)
            } label: {
                Image(systemName: "chevron.right")
                    .frame(width: Layout.minimumTapTarget, height: Layout.minimumTapTarget)
            }
            .disabled(!canStepForward)
            .accessibilityLabel("Next month")
            .accessibilityIdentifier("money.month.next")
        }
        .font(Typography.headline)
        .foregroundStyle(Palette.brand)
    }
}

/// What a screen shows instead of its content while it loads, when nobody is signed in, or when
/// the read failed with nothing to show; nil once there is content.
struct LoadPlaceholder: View {
    let phase: LoadPhase
    let loadingLabel: String
    let failedTitle: String
    let onSignIn: @MainActor () -> Void
    let retry: @MainActor () -> Void

    var body: some View {
        switch phase {
        case .loading, .loaded:
            VStack(alignment: .leading, spacing: Spacing.md) {
                SkeletonBlock(width: 180, height: 22)
                SkeletonRow().cardStyle()
                SkeletonRow().cardStyle()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(loadingLabel)
        case .signedOut:
            EmptyStateView(
                systemImage: "person.crop.circle",
                title: "Sign in to see your money",
                message: "Your clients' statements and your take-home are kept with your account.",
                action: .init("Sign in", handler: onSignIn),
            )
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: failedTitle,
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise", handler: retry),
            )
        }
    }
}

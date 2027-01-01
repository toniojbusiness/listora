import DesignSystem
import ListoraAPI
import SwiftUI

typealias SameItemAnswer = Components.Schemas.SameItemAnswer

/// The seller's "same item" answer about a listing, on its shop's card: what she said, and the
/// button that undoes it. The button first says in one sentence what goes back, and only then
/// does it (docs/features/shop-removal.md, "Undoing an answer"). Every word is the server's.
struct SameItemAnswerView: View {
    let answer: SameItemAnswer
    let isBusy: Bool
    let isEnabled: Bool
    let undo: () -> Void
    @State private var isAsking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(answer.words)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("sameItem.\(answer.marketplace.value2 ?? "").words")
            Button(answer.undoLabel) { isAsking = true }
                .buttonStyle(.listora(.tertiary, size: .compact))
                .loading(isBusy)
                .disabled(!isEnabled)
                // The words of the button line up with the words above it.
                .padding(.leading, -Spacing.sm)
                .accessibilityIdentifier("sameItem.\(answer.marketplace.value2 ?? "").undo")
        }
        .alert("\(answer.undoLabel)?", isPresented: $isAsking) {
            Button(answer.undoLabel, action: undo)
            Button("Keep it as the same item", role: .cancel) {}
        } message: {
            Text(answer.undoExplanation)
        }
    }
}

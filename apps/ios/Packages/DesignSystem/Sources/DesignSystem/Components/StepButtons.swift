import SwiftUI

/// The buttons that move one thing through its steps, side by side and each as wide as its words:
/// the next step filled, the others beside it, and an undo as text. They stack at accessibility
/// sizes. While one runs it shows a spinner and none can be tapped.
public struct StepButtons<Step: Hashable>: View {
    public struct Item {
        let step: Step
        let title: String
        /// The full name to VoiceOver, where a screen has the same button for many things.
        let label: String
        let isUndo: Bool
        let identifier: String

        public init(_ step: Step, title: String, label: String, isUndo: Bool = false, identifier: String) {
            self.step = step
            self.title = title
            self.label = label
            self.isUndo = isUndo
            self.identifier = identifier
        }
    }

    private let items: [Item]
    private let running: Step?
    private let isEnabled: Bool
    private let take: @MainActor (Step) -> Void

    /// `running` is the step being taken now, if any.
    public init(
        _ items: [Item],
        running: Step? = nil,
        isEnabled: Bool = true,
        take: @escaping @MainActor (Step) -> Void,
    ) {
        self.items = items
        self.running = running
        self.isEnabled = isEnabled
        self.take = take
    }

    public var body: some View {
        FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xs) {
            ForEach(items, id: \.step) { item in
                Button(item.title) { take(item.step) }
                    .buttonStyle(.listora(kind(of: item), size: .compact))
                    .loading(running == item.step)
                    .accessibilityLabel(item.label)
                    .accessibilityIdentifier(item.identifier)
            }
        }
        .disabled(!isEnabled || running != nil)
    }

    private func kind(of item: Item) -> ListoraButtonStyle.Kind {
        if item.isUndo {
            return .tertiary
        }
        return item.step == items.first?.step ? .primary : .secondary
    }
}

#Preview {
    VStack(alignment: .leading, spacing: Spacing.lg) {
        StepButtons([
            .init("pack", title: "Pack", label: "Pack: Denim jacket", identifier: "pack"),
            .init("ship", title: "Already Shipped", label: "Already Shipped: Denim jacket", identifier: "ship"),
        ]) { _ in }
        StepButtons([
            .init("ship", title: "Already Shipped", label: "Already Shipped: Denim jacket", identifier: "ship"),
            .init("undo", title: "Undo", label: "Undo packed: Denim jacket", isUndo: true, identifier: "undo"),
        ], running: "ship") { _ in }
    }
    .padding()
    .background(Palette.background)
}

import SwiftUI

/// The buttons that move one thing through its steps, side by side and each as wide as its words:
/// the next step filled, the others beside it, and an undo as text. They wrap where they do not fit
/// on one line; `axis: .vertical` stacks them, all as wide as the widest, at the end of a row whose
/// words need the room. While one runs it shows a spinner and none can be tapped.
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
    private let axis: Axis
    private let running: Step?
    private let isEnabled: Bool
    private let take: @MainActor (Step) -> Void

    /// `running` is the step being taken now, if any.
    public init(
        _ items: [Item],
        axis: Axis = .horizontal,
        running: Step? = nil,
        isEnabled: Bool = true,
        take: @escaping @MainActor (Step) -> Void,
    ) {
        self.items = items
        self.axis = axis
        self.running = running
        self.isEnabled = isEnabled
        self.take = take
    }

    public var body: some View {
        Group {
            if axis == .vertical {
                VStack(spacing: Spacing.xs) { buttons }
                    .fixedSize(horizontal: true, vertical: false)
            } else {
                FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xs) { buttons }
            }
        }
        .disabled(!isEnabled || running != nil)
    }

    private var buttons: some View {
        ForEach(items, id: \.step) { item in
            Button { take(item.step) } label: {
                Text(item.title)
                    .frame(maxWidth: axis == .vertical ? .infinity : nil)
            }
            .buttonStyle(.listora(kind(of: item), size: .compact))
            .loading(running == item.step)
            .accessibilityLabel(item.label)
            .accessibilityIdentifier(item.identifier)
        }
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

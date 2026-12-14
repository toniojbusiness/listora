#if DEBUG
    import DesignSystem
    import SwiftUI
    import UIKit

    /// A device for UI tests (`LISTORA_SCRIPTED_COMPOSE=1`, debug builds): the simulator has
    /// neither Messages nor a mail account, so this one says it can text and email, and opens a
    /// stand-in for their sheets that shows who the message is addressed to and its words, with
    /// Send and Cancel. Nothing is sent. Copy is the real pasteboard.
    public struct ScriptedUpdateDevice: UpdateDevice {
        public init() {}

        public var abilities: SendingAbilities {
            SendingAbilities(canSendText: true, canSendMail: true, relaysTexts: false)
        }

        public func composeSheet(
            _ draft: ComposeDraft,
            onFinish: @escaping @MainActor (ComposeOutcome) -> Void,
        ) -> AnyView {
            AnyView(ScriptedComposeSheet(draft: draft, onFinish: onFinish))
        }

        public func open(_: URL) async -> Bool {
            true
        }

        public func copy(_ words: String) {
            UIPasteboard.general.string = words
        }
    }

    private struct ScriptedComposeSheet: View {
        let draft: ComposeDraft
        let onFinish: @MainActor (ComposeOutcome) -> Void

        var body: some View {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        Text("A stand-in for \(draft.channel == .text ? "Messages" : "Mail"). Nothing is sent.")
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                        Text("To: \(draft.recipient)")
                            .font(Typography.emphasis)
                            .accessibilityIdentifier("compose.to")
                        if let subject = draft.subject {
                            Text("Subject: \(subject)")
                                .font(Typography.emphasis)
                                .accessibilityIdentifier("compose.subject")
                        }
                        Text(draft.body)
                            .font(Typography.body)
                            .accessibilityIdentifier("compose.body")
                    }
                    .foregroundStyle(Palette.textPrimary)
                    .padding(Spacing.md)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Palette.background)
                .navigationTitle(draft.channel == .text ? "New text" : "New email")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { onFinish(.cancelled) }
                            .accessibilityIdentifier("compose.cancel")
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Send") { onFinish(.sent) }
                            .accessibilityIdentifier("compose.send")
                    }
                }
            }
            .interactiveDismissDisabled()
        }
    }
#endif

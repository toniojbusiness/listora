import Foundation
import MessageUI
import SwiftUI
import UIKit

/// What the device does with a written update: says which ways it has, opens the message for
/// the seller to send, and copies the words. The app uses Messages, Mail, and the pasteboard;
/// tests record. Nothing here sends a message: the seller taps send in Messages or Mail.
@MainActor
public protocol UpdateDevice {
    var abilities: SendingAbilities { get }
    /// The message, written and addressed, for the seller to read, change, and send. `onFinish`
    /// runs once, when the seller sent it or closed it.
    func composeSheet(_ draft: ComposeDraft, onFinish: @escaping @MainActor (ComposeOutcome) -> Void) -> AnyView
    /// Opens a link (a `mailto:` one) in the app that takes it; false when none does.
    func open(_ url: URL) async -> Bool
    func copy(_ words: String)
}

/// ``UpdateDevice`` with Messages, Mail, and the system pasteboard.
public struct SystemUpdateDevice: UpdateDevice {
    public init() {}

    public var abilities: SendingAbilities {
        SendingAbilities(
            canSendText: MFMessageComposeViewController.canSendText(),
            canSendMail: MFMailComposeViewController.canSendMail(),
            // Not a layout choice: only a phone has a line of its own to text from.
            relaysTexts: UIDevice.current.userInterfaceIdiom != .phone,
        )
    }

    public func composeSheet(
        _ draft: ComposeDraft,
        onFinish: @escaping @MainActor (ComposeOutcome) -> Void,
    ) -> AnyView {
        switch draft.channel {
        case .text: AnyView(TextComposeSheet(draft: draft, onFinish: onFinish).ignoresSafeArea())
        case .email: AnyView(MailComposeSheet(draft: draft, onFinish: onFinish).ignoresSafeArea())
        }
    }

    public func open(_ url: URL) async -> Bool {
        await UIApplication.shared.open(url)
    }

    public func copy(_ words: String) {
        UIPasteboard.general.string = words
    }
}

/// Messages' own sheet with the text written and addressed.
private struct TextComposeSheet: UIViewControllerRepresentable {
    let draft: ComposeDraft
    let onFinish: @MainActor (ComposeOutcome) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let controller = MFMessageComposeViewController()
        controller.recipients = [draft.recipient]
        controller.body = draft.body
        controller.messageComposeDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_: MFMessageComposeViewController, context _: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        private let onFinish: @MainActor (ComposeOutcome) -> Void

        init(onFinish: @escaping @MainActor (ComposeOutcome) -> Void) {
            self.onFinish = onFinish
        }

        func messageComposeViewController(
            _: MFMessageComposeViewController,
            didFinishWith result: MessageComposeResult,
        ) {
            let outcome: ComposeOutcome = switch result {
            case .sent: .sent
            case .cancelled: .cancelled
            case .failed: .failed
            @unknown default: .cancelled
            }
            // Messages and Mail call their delegate on the main thread; the protocol does not say so.
            let onFinish = onFinish
            MainActor.assumeIsolated { onFinish(outcome) }
        }
    }
}

/// Mail's own sheet with the email written and addressed.
private struct MailComposeSheet: UIViewControllerRepresentable {
    let draft: ComposeDraft
    let onFinish: @MainActor (ComposeOutcome) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let controller = MFMailComposeViewController()
        controller.setToRecipients([draft.recipient])
        controller.setSubject(draft.subject ?? "")
        controller.setMessageBody(draft.body, isHTML: false)
        controller.mailComposeDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_: MFMailComposeViewController, context _: Context) {}

    final class Coordinator: NSObject, MFMailComposeViewControllerDelegate {
        private let onFinish: @MainActor (ComposeOutcome) -> Void

        init(onFinish: @escaping @MainActor (ComposeOutcome) -> Void) {
            self.onFinish = onFinish
        }

        func mailComposeController(
            _: MFMailComposeViewController,
            didFinishWith result: MFMailComposeResult,
            error _: (any Error)?,
        ) {
            let outcome: ComposeOutcome = switch result {
            case .sent: .sent
            case .saved: .saved
            case .cancelled: .cancelled
            case .failed: .failed
            @unknown default: .cancelled
            }
            // Messages and Mail call their delegate on the main thread; the protocol does not say so.
            let onFinish = onFinish
            MainActor.assumeIsolated { onFinish(outcome) }
        }
    }
}

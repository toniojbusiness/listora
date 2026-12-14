import Core
import Foundation

/// What this device can do with a written update.
public struct SendingAbilities: Equatable, Sendable {
    /// Messages can send from here (`MFMessageComposeViewController.canSendText`).
    public var canSendText: Bool
    /// Mail has an account here (`MFMailComposeViewController.canSendMail`).
    public var canSendMail: Bool
    /// True on a device with no phone line of its own (an iPad): a text to someone without
    /// iMessage leaves through the seller's iPhone, once Text Message Forwarding is on there.
    public var relaysTexts: Bool

    public init(canSendText: Bool, canSendMail: Bool, relaysTexts: Bool) {
        self.canSendText = canSendText
        self.canSendMail = canSendMail
        self.relaysTexts = relaysTexts
    }
}

/// One way to send a client their update, as the screen offers it on this device: whether it can
/// be opened here, and a sentence that says what it does or why it cannot.
public struct SendingWay: Equatable, Sendable {
    public let channel: UpdateChannel
    /// The client's phone number or email address; nil when their profile has none.
    public let address: String?
    public let isAvailable: Bool
    public let detail: String

    /// The ways for a client, a text first.
    public static func ways(
        for client: ClientReference,
        reach: [UpdateReach],
        on device: SendingAbilities,
    ) -> [SendingWay] {
        UpdateChannel.allCases.map { channel in
            let address = reach.first { $0.channel == channel }?.address
            switch channel {
            case .text: return text(to: address, client: client, on: device)
            case .email: return email(to: address, client: client, on: device)
            }
        }
    }

    private static func text(to phone: String?, client: ClientReference, on device: SendingAbilities) -> SendingWay {
        guard let phone else {
            return SendingWay(
                channel: .text, address: nil, isAvailable: false,
                detail: "\(client.label) has no phone number. Add one on their profile to text them.",
            )
        }
        guard device.canSendText else {
            return SendingWay(
                channel: .text, address: phone, isAvailable: false,
                detail: device.relaysTexts
                    ? "This device can't send texts yet. Sign in to Messages here, or on your iPhone turn on "
                    + "Text Message Forwarding for this device (Settings > Apps > Messages). Copy still works."
                    : "This device can't send texts. Copy still works.",
            )
        }
        return SendingWay(
            channel: .text, address: phone, isAvailable: true,
            detail: device.relaysTexts
                ? "Opens Messages with the update written, to \(phone). A text to someone without iMessage "
                + "goes through your iPhone: turn on Text Message Forwarding for this device there."
                : "Opens Messages with the update written, to \(phone).",
        )
    }

    private static func email(to address: String?, client: ClientReference, on device: SendingAbilities) -> SendingWay {
        guard let address else {
            return SendingWay(
                channel: .email, address: nil, isAvailable: false,
                detail: "\(client.label) has no email address. Add one on their profile to email them.",
            )
        }
        return SendingWay(
            channel: .email, address: address, isAvailable: true,
            detail: device.canSendMail
                ? "Opens Mail with the update written, to \(address)."
                : "Mail isn't set up on this device, so this opens your mail app with the update written, "
                + "to \(address).",
        )
    }
}

/// The message the device opens, written and addressed.
public struct ComposeDraft: Hashable, Identifiable, Sendable {
    public let channel: UpdateChannel
    /// The client's phone number or email address.
    public let recipient: String
    /// An email's subject; nil for a text.
    public let subject: String?
    public let body: String

    public var id: String {
        "\(channel.rawValue):\(recipient)"
    }

    public init(channel: UpdateChannel, recipient: String, subject: String?, body: String) {
        self.channel = channel
        self.recipient = recipient
        self.subject = subject
        self.body = body
    }
}

/// How the message the device opened ended.
public enum ComposeOutcome: Equatable, Sendable {
    /// The seller tapped send: the message is on its way from their own number or mail.
    case sent
    /// Mail kept it as a draft.
    case saved
    case cancelled
    case failed
}

/// A `mailto:` link that opens the default mail app with an email written and addressed.
enum MailLink {
    static func url(to address: String, subject: String, body: String) -> URL? {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = address
        components.queryItems = [
            URLQueryItem(name: "subject", value: subject),
            URLQueryItem(name: "body", value: body),
        ]
        // A mail app reads "+" as a space, so a literal one must go out encoded.
        components.percentEncodedQuery = components.percentEncodedQuery?
            .replacingOccurrences(of: "+", with: "%2B")
        return components.url
    }
}

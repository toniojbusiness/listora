import Core
import Foundation

/// How a client's update goes to them: a text to their phone number, or an email.
public enum UpdateChannel: String, CaseIterable, Hashable, Sendable {
    case text
    case email

    /// The way's name on a choice: "Text", "Email".
    public var title: String {
        switch self {
        case .text: "Text"
        case .email: "Email"
        }
    }

    /// What opening the message is called: "Open text", "Open email".
    var openTitle: String {
        switch self {
        case .text: "Open text"
        case .email: "Open email"
        }
    }
}

/// How an update went out, as the sent log keeps it.
public enum SentVia: Hashable, Sendable {
    /// The text the app opened, sent by the seller.
    case text
    /// The email the app opened, sent by the seller.
    case email
    /// Copied, and sent another way.
    case other
    /// A way added after this build.
    case unknown

    /// The way the sent log's line ends: "by text", "another way".
    var phrase: String {
        switch self {
        case .text: "by text"
        case .email: "by email"
        case .other: "another way"
        case .unknown: ""
        }
    }
}

/// When a client wants their update.
public enum UpdateCadence: Hashable, Sendable {
    case weekly
    case beforePayday
    /// A choice added after this build.
    case other

    var title: String {
        switch self {
        case .weekly: "Weekly"
        case .beforePayday: "Before payday"
        case .other: "Updates"
        }
    }
}

/// One line of a client's sent log: the day the seller sent their update, and how.
public struct SentUpdate: Hashable, Identifiable, Sendable {
    public let id: String
    /// The seller's own day it went out, `YYYY-MM-DD`.
    public let sentOn: String
    public let via: SentVia

    public init(id: String, sentOn: String, via: SentVia) {
        self.id = id
        self.sentOn = sentOn
        self.via = via
    }

    /// "Sent Dec 13 by text".
    var line: String {
        let day = UpdateFormatting.day(sentOn)
        return via.phrase.isEmpty ? "Sent \(day)" : "Sent \(day) \(via.phrase)"
    }
}

/// Whether a client is due an update. The rule and the sentence are the server's.
public struct UpdateDue: Hashable, Sendable {
    public let isDue: Bool
    /// The sentence to show as given: "Due today", "Next due Dec 25".
    public let label: String

    public init(isDue: Bool, label: String) {
        self.isDue = isDue
        self.label = label
    }
}

/// A way the client's profile allows, with the phone number or the email address it reaches.
public struct UpdateReach: Hashable, Sendable {
    public let channel: UpdateChannel
    public let address: String

    public init(channel: UpdateChannel, address: String) {
        self.channel = channel
        self.address = address
    }
}

/// A client in the list of updates.
public struct ClientUpdateSummary: Hashable, Identifiable, Sendable {
    public let client: ClientReference
    public let cadence: UpdateCadence
    public let due: UpdateDue
    /// The update in one line, as the server wrote it: "5 listed, 2 sold, $58.20 owed".
    public let summary: String
    public let lastSent: SentUpdate?

    public var id: String {
        client.id
    }

    public init(
        client: ClientReference,
        cadence: UpdateCadence,
        due: UpdateDue,
        summary: String,
        lastSent: SentUpdate?,
    ) {
        self.client = client
        self.cadence = cadence
        self.due = due
        self.summary = summary
        self.lastSent = lastSent
    }
}

/// Every client's update in short, the ones due first.
public struct ClientUpdatesList: Hashable, Sendable {
    public let clients: [ClientUpdateSummary]
    public let dueCount: Int

    public init(clients: [ClientUpdateSummary], dueCount: Int) {
        self.clients = clients
        self.dueCount = dueCount
    }
}

/// The update written for a client: the words as a text and as an email, how it can reach them,
/// and their sent log. Every word and number is the server's.
public struct ClientUpdate: Hashable, Sendable {
    public let client: ClientReference
    public let cadence: UpdateCadence
    public let due: UpdateDue
    public let summary: String
    /// The way the update goes to this client; nil when their profile has no phone or email.
    public let channel: UpdateChannel?
    public let reach: [UpdateReach]
    public let text: String
    public let emailSubject: String
    public let emailBody: String
    /// True while the client's share still rests on estimated fees: the words say "about".
    public let owedIsEstimated: Bool
    /// The sent log, the newest first.
    public let sent: [SentUpdate]

    public init(
        client: ClientReference,
        cadence: UpdateCadence,
        due: UpdateDue,
        summary: String,
        channel: UpdateChannel?,
        reach: [UpdateReach],
        text: String,
        emailSubject: String,
        emailBody: String,
        owedIsEstimated: Bool,
        sent: [SentUpdate],
    ) {
        self.client = client
        self.cadence = cadence
        self.due = due
        self.summary = summary
        self.channel = channel
        self.reach = reach
        self.text = text
        self.emailSubject = emailSubject
        self.emailBody = emailBody
        self.owedIsEstimated = owedIsEstimated
        self.sent = sent
    }

    /// The phone number or email address the way reaches; nil when the profile has none.
    func address(for channel: UpdateChannel) -> String? {
        reach.first { $0.channel == channel }?.address
    }

    /// The words as the way sends them.
    func words(for channel: UpdateChannel) -> String {
        switch channel {
        case .text: text
        case .email: emailBody
        }
    }
}

/// Days as the update screens write them.
enum UpdateFormatting {
    /// `2026-12-13` as "Dec 13"; the day as given when it is not one.
    static func day(_ day: String, locale: Locale = .autoupdatingCurrent) -> String {
        guard let date = try? Date(day, strategy: .iso8601.year().month().day()) else { return day }
        return date.formatted(
            Date.FormatStyle(locale: locale, timeZone: .gmt).month(.abbreviated).day(),
        )
    }
}

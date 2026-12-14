import APIClient
import Core
import Foundation
import Observation

/// What the update screen says after something the seller did.
public struct UpdateNotice: Equatable, Sendable {
    public let message: String
    public let isFailure: Bool

    static func done(_ message: String) -> UpdateNotice {
        UpdateNotice(message: message, isFailure: false)
    }

    static func failure(_ message: String) -> UpdateNotice {
        UpdateNotice(message: message, isFailure: true)
    }
}

/// One client's update: the words the server wrote, the way it goes, opening it for the seller
/// to send, Copy, and the sent log. Listora sends nothing. The model opens the message in
/// Messages or Mail (``UpdateDevice``), and logs the update as sent only when the seller sent it
/// there or says they sent it another way.
@MainActor
@Observable
public final class ClientUpdateModel {
    public let client: ClientReference
    public private(set) var update: ClientUpdate?
    public private(set) var phase: UpdateLoadPhase = .loading
    /// Set while the update shown is the copy saved on this device, with no connection. It can
    /// still be read, opened, and copied; logging it as sent needs the server.
    public private(set) var savedCopy: SavedCopy?
    /// The way whose words the screen shows; the client's own way until the seller picks another.
    public private(set) var channel: UpdateChannel = .text
    /// The message to open, while Messages or Mail shows it.
    public var draft: ComposeDraft?
    public var notice: UpdateNotice?
    /// True while a change is on its way to the server.
    public private(set) var isWorking = false
    /// An update that went out but could not be logged yet; "Log it" tries again.
    public private(set) var unlogged: SentVia?

    private let service: any ClientUpdatesService
    private let device: any UpdateDevice
    private let timeZone: @MainActor () -> String
    private let isSignedIn: @MainActor () -> Bool
    private let onChanged: @MainActor () -> Void
    private let makeKey: @MainActor () -> String
    /// The key of the log entry being made, kept across retries so it is made once.
    private var logKey: String?
    private var hasChosenChannel = false

    public init(
        client: ClientReference,
        service: any ClientUpdatesService,
        device: any UpdateDevice,
        timeZone: @escaping @MainActor () -> String = { TimeZone.autoupdatingCurrent.identifier },
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        onChanged: @escaping @MainActor () -> Void = {},
        makeKey: @escaping @MainActor () -> String = { UUID().uuidString },
    ) {
        self.client = client
        self.service = service
        self.device = device
        self.timeZone = timeZone
        self.isSignedIn = isSignedIn
        self.onChanged = onChanged
        self.makeKey = makeKey
    }

    /// The ways to send the update as this device offers them, a text first.
    public var ways: [SendingWay] {
        SendingWay.ways(for: update?.client ?? client, reach: update?.reach ?? [], on: device.abilities)
    }

    /// The way the screen shows now.
    public var way: SendingWay? {
        ways.first { $0.channel == channel }
    }

    /// The words the screen shows: the text, or the email's body.
    public var words: String? {
        update?.words(for: channel)
    }

    public func load() async {
        guard isSignedIn() else {
            update = nil
            savedCopy = nil
            phase = .signedOut
            return
        }
        if update == nil {
            phase = .loading
        }
        do {
            let zone = timeZone()
            let read = try await OfflineRead.saved { try await service.update(clientID: client.id, timeZone: zone) }
            show(read.value, savedAt: read.savedAt)
            phase = .loaded
        } catch {
            phase = .failed(message: error.message)
        }
    }

    /// Shows `loaded`: the server's answer of now, or with `savedAt` the copy saved then.
    private func show(_ loaded: ClientUpdate, savedAt: Date? = nil) {
        update = loaded
        savedCopy = SavedCopy(savedAt: savedAt)
        if !hasChosenChannel, let own = loaded.channel {
            channel = own
        }
    }

    /// Shows the update as `channel` sends it and, when the client can be reached that way,
    /// keeps it as how they get their update.
    public func choose(_ channel: UpdateChannel) async {
        hasChosenChannel = true
        self.channel = channel
        guard let update, update.channel != channel, update.address(for: channel) != nil else { return }
        do {
            try await show(service.setChannel(clientID: client.id, channel: channel, timeZone: timeZone()))
            onChanged()
        } catch {
            notice = .failure("Couldn't keep \(channel.title.lowercased()) as their way: \(error.message)")
        }
    }

    /// Opens the update, written and addressed, for the seller to read, change, and send.
    public func open() async {
        guard let update, let way, way.isAvailable, let address = way.address else { return }
        switch channel {
        case .text:
            draft = ComposeDraft(channel: .text, recipient: address, subject: nil, body: update.text)
        case .email:
            if device.abilities.canSendMail {
                draft = ComposeDraft(
                    channel: .email, recipient: address, subject: update.emailSubject, body: update.emailBody,
                )
                return
            }
            // No account in Mail: the default mail app takes the same words through a link. It
            // does not say whether the email went, so the seller marks it sent themselves.
            guard let link = MailLink.url(to: address, subject: update.emailSubject, body: update.emailBody),
                  await device.open(link)
            else {
                notice = .failure("No mail app is set up on this device. Copy the update instead.")
                return
            }
            notice = .done("Opened in your mail app. Once it's sent, tap Mark as sent.")
        }
    }

    /// Messages or Mail closed: an update the seller sent goes on the log; anything else does not.
    /// `channel` is the closed message's way, for a sheet the system took down before it answered.
    public func finishedComposing(_ outcome: ComposeOutcome, of channel: UpdateChannel? = nil) async {
        let sentBy: SentVia? = switch channel ?? draft?.channel {
        case .text: .text
        case .email: .email
        case nil: nil
        }
        draft = nil
        switch outcome {
        case .sent:
            if let sentBy {
                await log(sentBy)
            }
        case .saved:
            notice = .done("Saved as a draft in Mail. It isn't logged as sent.")
        case .failed:
            notice = .failure("The message didn't go. Try again, or copy the update.")
        case .cancelled:
            break
        }
    }

    /// Copies the words the screen shows, to paste anywhere.
    public func copy() {
        guard let words else { return }
        device.copy(words)
        notice = .done("Copied. Once you've sent it, tap Mark as sent.")
    }

    /// The seller sent the update another way.
    public func markSent() async {
        await log(.other)
    }

    /// Tries again to log an update that went out.
    public func logUnlogged() async {
        guard let unlogged else { return }
        await log(unlogged)
    }

    private func log(_ via: SentVia) async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        let key = logKey ?? makeKey()
        logKey = key
        do {
            try await show(service.recordSent(
                clientID: client.id, via: via, timeZone: timeZone(), idempotencyKey: key,
            ))
            logKey = nil
            unlogged = nil
            notice = .done(via == .other ? "Marked as sent today." : "Sent \(via.phrase). Logged for today.")
            onChanged()
        } catch {
            unlogged = via
            notice = .failure("Couldn't log it as sent: \(error.message)")
        }
    }

    /// Takes a line off the sent log, for one marked by mistake.
    public func remove(_ sent: SentUpdate) async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            try await service.deleteSent(clientID: client.id, sentID: sent.id)
        } catch {
            // A line already gone is what was asked for; the read below shows the log as it is.
            guard error.statusCode == 404 else {
                notice = .failure("Couldn't take it off the log: \(error.message)")
                return
            }
        }
        await load()
        onChanged()
    }
}

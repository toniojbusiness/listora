import APIClient
import Core
import Foundation
import SwiftUI
@testable import ClientUpdatesFeature

let newYork = "America/New_York"

/// Invented clients.
let jane = ClientReference(id: "client-jane", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "coral")
let sam = ClientReference(id: "client-sam", number: 2, name: "Sam Poe", codeLetters: "SP", colorName: "teal")

let dueToday = UpdateDue(isDue: true, label: "Due today")
let nextWeek = UpdateDue(isDue: false, label: "Next due Dec 20")

/// An update as the server writes it: Jane, weekly, reachable both ways, due today.
func makeUpdate(
    client: ClientReference = jane,
    due: UpdateDue = dueToday,
    channel: UpdateChannel? = .text,
    reach: [UpdateReach] = [
        UpdateReach(channel: .text, address: "+1 555 010 0199"),
        UpdateReach(channel: .email, address: "jane.roe@example.com"),
    ],
    owedIsEstimated: Bool = false,
    sent: [SentUpdate] = [],
) -> ClientUpdate {
    ClientUpdate(
        client: client,
        cadence: .weekly,
        due: due,
        summary: "2 listed, 1 sold, $36.00 owed",
        channel: channel,
        reach: reach,
        text: "Hi Jane, here's this week's update on your items.",
        emailSubject: "Update on your items, Dec 13",
        emailBody: "Hi Jane, here's this week's update on your items.\n\nThanks,\nSam Rivera",
        owedIsEstimated: owedIsEstimated,
        sent: sent,
    )
}

func summary(_ client: ClientReference, due: UpdateDue, lastSent: SentUpdate? = nil) -> ClientUpdateSummary {
    ClientUpdateSummary(
        client: client, cadence: .weekly, due: due, summary: "0 listed, 0 sold", lastSent: lastSent,
    )
}

func failure(_ message: String, status: Int = 500) -> APIFailure {
    APIFailure(
        statusCode: status,
        code: status == 404 ? "not_found" : "internal_error",
        message: message,
        retryable: false,
    )
}

/// A server in small: it keeps one client's update, how it goes to them, and their sent log.
final class FakeClientUpdatesService: ClientUpdatesService, @unchecked Sendable {
    enum Call: Hashable {
        case updates(timeZone: String)
        case update(String, timeZone: String)
        case setChannel(String, UpdateChannel)
        case recordSent(String, SentVia, key: String)
        case deleteSent(String, sentID: String)
    }

    private let lock = NSLock()
    private var _calls: [Call] = []
    private var _failures: [String: [APIFailure]] = [:]
    private var _update: ClientUpdate
    private var _list: ClientUpdatesList
    private var _keys: Set<String> = []

    init(
        update: ClientUpdate = makeUpdate(),
        list: ClientUpdatesList = ClientUpdatesList(
            clients: [summary(jane, due: dueToday), summary(sam, due: nextWeek)], dueCount: 1,
        ),
    ) {
        _update = update
        _list = list
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    var calls: [Call] {
        locked { _calls }
    }

    var update: ClientUpdate {
        get { locked { _update } }
        set { locked { _update = newValue } }
    }

    var list: ClientUpdatesList {
        get { locked { _list } }
        set { locked { _list = newValue } }
    }

    /// The next call of `operation` fails with `failure`.
    func fail(_ operation: String, with failure: APIFailure) {
        locked { _failures[operation, default: []].append(failure) }
    }

    private func record(_ call: Call, _ operation: String) throws(APIFailure) {
        let failure: APIFailure? = locked {
            _calls.append(call)
            guard var queue = _failures[operation], !queue.isEmpty else { return nil }
            let next = queue.removeFirst()
            _failures[operation] = queue
            return next
        }
        if let failure {
            throw failure
        }
    }

    func updates(timeZone: String) async throws(APIFailure) -> ClientUpdatesList {
        try record(.updates(timeZone: timeZone), "updates")
        return list
    }

    func update(clientID: String, timeZone: String) async throws(APIFailure) -> ClientUpdate {
        try record(.update(clientID, timeZone: timeZone), "update")
        return update
    }

    func setChannel(
        clientID: String,
        channel: UpdateChannel,
        timeZone _: String,
    ) async throws(APIFailure) -> ClientUpdate {
        try record(.setChannel(clientID, channel), "setChannel")
        return locked {
            _update = _update.with(channel: channel)
            return _update
        }
    }

    func recordSent(
        clientID: String,
        via: SentVia,
        timeZone _: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> ClientUpdate {
        try record(.recordSent(clientID, via, key: idempotencyKey), "recordSent")
        return locked {
            // The same key twice is one line, as the server's idempotency keeps it.
            if _keys.insert(idempotencyKey).inserted {
                let line = SentUpdate(id: "sent-\(_update.sent.count + 1)", sentOn: "2026-12-13", via: via)
                _update = _update.with(due: nextWeek, sent: [line] + _update.sent)
            }
            return _update
        }
    }

    func deleteSent(clientID: String, sentID: String) async throws(APIFailure) {
        try record(.deleteSent(clientID, sentID: sentID), "deleteSent")
        locked {
            let left = _update.sent.filter { $0.id != sentID }
            _update = _update.with(due: left.isEmpty ? dueToday : _update.due, sent: left)
        }
    }
}

extension ClientUpdate {
    func with(channel: UpdateChannel? = nil, due: UpdateDue? = nil, sent: [SentUpdate]? = nil) -> ClientUpdate {
        ClientUpdate(
            client: client,
            cadence: cadence,
            due: due ?? self.due,
            summary: summary,
            channel: channel ?? self.channel,
            reach: reach,
            text: text,
            emailSubject: emailSubject,
            emailBody: emailBody,
            owedIsEstimated: owedIsEstimated,
            sent: sent ?? self.sent,
        )
    }
}

/// A device that records what it was asked, with the abilities a test gives it.
@MainActor
final class FakeUpdateDevice: UpdateDevice {
    var abilities: SendingAbilities
    /// Whether an app takes a `mailto:` link.
    var opensLinks = true
    private(set) var copied: [String] = []
    private(set) var opened: [URL] = []

    init(canSendText: Bool = true, canSendMail: Bool = true, relaysTexts: Bool = false) {
        abilities = SendingAbilities(canSendText: canSendText, canSendMail: canSendMail, relaysTexts: relaysTexts)
    }

    func composeSheet(_: ComposeDraft, onFinish _: @escaping @MainActor (ComposeOutcome) -> Void) -> AnyView {
        AnyView(EmptyView())
    }

    func open(_ url: URL) async -> Bool {
        opened.append(url)
        return opensLinks
    }

    func copy(_ words: String) {
        copied.append(words)
    }
}

/// Whether someone is signed in, for a test that starts signed out.
@MainActor
final class Session {
    var isSignedIn = true
}

/// Jane's update model on a fake server and device, in New York, with keys `key-1`, `key-2`, ...
@MainActor
func makeModel(
    _ service: FakeClientUpdatesService,
    device: FakeUpdateDevice = FakeUpdateDevice(),
    session: Session = Session(),
    onChanged: @escaping @MainActor () -> Void = {},
) -> ClientUpdateModel {
    var keys = 0
    return ClientUpdateModel(
        client: jane,
        service: service,
        device: device,
        timeZone: { newYork },
        isSignedIn: { session.isSignedIn },
        onChanged: onChanged,
        makeKey: {
            keys += 1
            return "key-\(keys)"
        },
    )
}

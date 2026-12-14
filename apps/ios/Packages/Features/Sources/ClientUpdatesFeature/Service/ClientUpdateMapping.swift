import Core
import Foundation
import ListoraAPI

/// The contract's updates as the feature's own values. A value this build does not know (a way,
/// a cadence added later) is kept as "unknown" and never guessed at.
extension ClientUpdatesList {
    init(_ list: Components.Schemas.ClientUpdateList) {
        self.init(clients: list.data.map(ClientUpdateSummary.init), dueCount: Int(list.dueCount))
    }
}

extension ClientUpdateSummary {
    init(_ summary: Components.Schemas.ClientUpdateSummary) {
        self.init(
            client: ClientReference(summary.client),
            cadence: UpdateCadence(summary.cadence),
            due: UpdateDue(summary.due),
            summary: summary.summary,
            lastSent: summary.lastSent.map(SentUpdate.init),
        )
    }
}

extension ClientUpdate {
    init(_ update: Components.Schemas.ClientUpdate) {
        self.init(
            client: ClientReference(update.client),
            cadence: UpdateCadence(update.cadence),
            due: UpdateDue(update.due),
            summary: update.summary,
            channel: update.channel.flatMap(UpdateChannel.init),
            reach: update.reach.compactMap { way in
                UpdateChannel(way.channel).map { UpdateReach(channel: $0, address: way.address) }
            },
            text: update.text,
            emailSubject: update.email.subject,
            emailBody: update.email.body,
            owedIsEstimated: update.facts.owedEstimated,
            sent: update.sent.map(SentUpdate.init),
        )
    }
}

extension ClientReference {
    init(_ client: Components.Schemas.ItemClient) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.value1?.rawValue ?? client.color.value2,
        )
    }
}

extension UpdateDue {
    init(_ due: Components.Schemas.ClientUpdateDue) {
        self.init(isDue: due.due, label: due.label)
    }
}

extension SentUpdate {
    init(_ sent: Components.Schemas.ClientUpdateSent) {
        self.init(id: sent.id, sentOn: sent.sentOn, via: SentVia(sent.via))
    }
}

extension UpdateCadence {
    init(_ cadence: Components.Schemas.ClientUpdateCadence) {
        switch cadence.value1 {
        case .weekly: self = .weekly
        case .beforePayday: self = .beforePayday
        case nil: self = .other
        }
    }
}

extension UpdateChannel {
    /// Nil for a way added after this build, which the app offers only as Copy.
    init?(_ channel: Components.Schemas.ClientUpdateChannel) {
        switch channel.value1 {
        case .text: self = .text
        case .email: self = .email
        case nil: return nil
        }
    }

    var known: Components.Schemas.KnownClientUpdateChannel {
        switch self {
        case .text: .text
        case .email: .email
        }
    }
}

extension SentVia {
    init(_ via: Components.Schemas.ClientUpdateSentVia) {
        switch via.value1 {
        case .text: self = .text
        case .email: self = .email
        case .other: self = .other
        case nil: self = .unknown
        }
    }

    /// The way as the server takes it; the app only ever records the three it knows.
    var known: Components.Schemas.KnownClientUpdateSentVia {
        switch self {
        case .text: .text
        case .email: .email
        case .other, .unknown: .other
        }
    }
}

import DesignSystem
import Foundation
import ListoraAPI

/// The contract's clients as the feature's own values, and the feature's details as the
/// contract's request bodies.
extension ClientDirectory {
    init(_ list: Components.Schemas.ClientList) {
        self.init(
            clients: list.data.map(Client.init).sorted { $0.number < $1.number },
            unsortedItemCount: Int(list.unsortedItemCount),
            ownItemCount: Int(list.ownItemCount),
        )
    }
}

extension Client {
    init(_ client: Components.Schemas.Client) {
        self.init(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.name ?? "",
            phone: client.phone,
            email: client.email,
            updateCadence: ClientUpdateCadence(client.updateCadence),
            payout: client.payoutMethod.map { ClientPayout(label: $0.label, handle: $0.handle) },
            itemCount: Int(client.itemCount),
            itemsNote: client.itemsNote,
            nextCode: client.nextCode,
            nextCodeSet: client.nextCodeSet,
            nextCodeNote: client.nextCodeNote,
            salesNote: client.salesNote,
        )
    }
}

extension ClientUpdateCadence {
    init(_ cadence: Components.Schemas.ClientUpdateCadence) {
        switch cadence.value1 {
        case .weekly: self = .weekly
        case .beforePayday: self = .beforePayday
        case nil: self = .other(cadence.value2 ?? "")
        }
    }

    /// The choice as the server takes it. One this build does not know cannot be sent back, so
    /// saving such a client's other details sets the server's own default, before payday.
    var known: Components.Schemas.KnownClientUpdateCadence {
        switch self {
        case .weekly: .weekly
        case .beforePayday, .other: .beforePayday
        }
    }
}

extension ClientDetails {
    var createBody: Components.Schemas.ClientCreate {
        .init(
            name: name,
            codeLetters: codeLetters,
            color: color.known,
            phone: phone,
            email: email,
            updateCadence: updateCadence.known,
            payoutMethod: payoutBody,
        )
    }

    var replaceBody: Components.Schemas.ClientReplace {
        .init(
            name: name,
            codeLetters: codeLetters,
            color: color.known,
            phone: phone,
            email: email,
            updateCadence: updateCadence.known,
            payoutMethod: payoutBody,
        )
    }

    private var payoutBody: Components.Schemas.ClientPayoutMethod? {
        payout.map { .init(label: $0.label, handle: $0.handle) }
    }
}

extension ClientColor {
    /// The design system's shade as the contract names it. The two sets are the same ten names
    /// (`ClientMappingTests` holds them together); coral stands in should they ever part.
    var known: Components.Schemas.KnownClientColor {
        Components.Schemas.KnownClientColor(rawValue: rawValue) ?? .coral
    }
}

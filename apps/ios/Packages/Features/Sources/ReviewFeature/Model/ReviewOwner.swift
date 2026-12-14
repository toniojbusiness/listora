import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// The client an item under review is sold for, with the item's code: what the review shows so
/// the seller sees whose item it is and the code to write on its tag (docs/features/clients.md).
/// The seller's own items, and ones not sorted yet, have none and show nothing.
struct ReviewOwner: Equatable, Sendable {
    let client: ClientReference
    /// The code the seller sees on the item (`JR044`), once the item has one.
    let code: String?

    /// Nil for an item that is not a client's.
    init?(_ item: Item) {
        guard item.ownership?.value1 == .client, let client = item.client else { return nil }
        self.client = ClientReference(
            id: client.id,
            number: Int(client.number),
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.color.value1?.rawValue ?? client.color.value2,
        )
        code = item.clientCode
    }

    /// The client's color in the design system.
    var color: ClientColor {
        ClientColor.named(client.colorName, clientNumber: client.number)
    }
}

extension ReviewFlowModel {
    /// The client the item is sold for and its code; nil for an item that is not a client's.
    var owner: ReviewOwner? {
        item.flatMap(ReviewOwner.init)
    }
}

/// Whose the item is, as bright tags in the client's color: "Client 1", then the item's code. An
/// item still waiting for its code shows the client alone.
struct ReviewOwnerTags: View {
    let owner: ReviewOwner
    /// The accessibility identifier of the code's tag.
    var codeIdentifier = "review.code"

    var body: some View {
        FlowLayout {
            BrightTag(owner.client.label, style: .client(owner.color))
                .accessibilityIdentifier("review.client")
            if let code = owner.code {
                BrightTag(code, style: .client(owner.color))
                    .accessibilityIdentifier(codeIdentifier)
            }
        }
    }
}

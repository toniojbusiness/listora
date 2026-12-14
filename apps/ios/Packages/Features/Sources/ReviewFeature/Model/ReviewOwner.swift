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

    /// Whose an item that is not a client's is, where the review says so: "My own", or "To sort"
    /// for one from before clients.
    var ownershipLabel: String? {
        guard let ownership = item?.ownership else { return nil }
        // A kind added after this build shows with the unsorted ones, as the contract says.
        return switch ownership.value1 {
        case .own: "My own"
        case .client: nil
        case .unsorted, nil: "To sort"
        }
    }

    /// Whether the review offers moving the item to another client or to the seller's own: a
    /// client's item always, any other only in an account that has clients to move it to.
    var offersMove: Bool {
        item != nil && (owner != nil || accountHasClients)
    }

    /// Asks once whether the account has clients, for an item that is not a client's. A failed
    /// read is asked again the next time; until then no move is offered for such an item.
    func checkClients() async {
        guard !hasAskedForClients, let item, ReviewOwner(item) == nil else { return }
        if let hasClients = try? await service.hasClients() {
            accountHasClients = hasClients
            hasAskedForClients = true
        }
    }

    /// The item sheet closed: the item may have a new owner, code, and version. Reads it again, so
    /// the review shows whose it is now and its next save goes on top of the move. The details
    /// the seller has typed stay as they are.
    func ownerMayHaveChanged() async {
        guard let latest = try? await service.item(id: request.itemID) else { return }
        item = latest
        if saved != nil {
            saved?.clientCode = latest.clientCode
            saved?.owner = ReviewOwner(latest)
        }
        // Moved to the seller's own, it can go back to a client only if there still is one.
        await checkClients()
    }
}

extension Components.Schemas.ItemSummary {
    /// The item under review as the lists name it, which is what the clients' item sheet takes.
    init(reviewing item: Item) {
        self.init(
            id: item.id,
            sku: item.sku,
            status: item.status,
            title: item.details.title,
            brand: item.details.brand,
            sizeLabel: item.details.sizeLabel,
            listPrice: item.details.listPrice,
            coverPhoto: item.photos.first,
            listings: item.listings.map {
                .init(
                    listingId: $0.id,
                    marketplace: $0.marketplace,
                    mode: $0.mode,
                    status: $0.status,
                    statusDisplay: $0.statusDisplay,
                )
            },
            ownership: item.ownership,
            client: item.client,
            clientCode: item.clientCode,
            pickup: item.pickup,
            returnedOn: item.returnedOn,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
        )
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

/// Asks whether the account has clients once the item under review is read, where the review can
/// move items: the seller's own item offers the move only then. On the review's header, which is
/// there whether or not ``ReviewOwnerSection`` shows anything yet.
private struct ClientsCheck: ViewModifier {
    let model: ReviewFlowModel
    @Environment(\.clientItemSheet) private var clientItemSheet

    func body(content: Content) -> some View {
        content.task(id: model.item?.id) {
            if clientItemSheet != nil {
                await model.checkClients()
            }
        }
    }
}

extension View {
    /// Finds out, for `model`'s item, whether ``ReviewOwnerSection`` can offer a move.
    func checksClients(for model: ReviewFlowModel) -> some View {
        modifier(ClientsCheck(model: model))
    }
}

/// Whose the item is on its review, and the way to change it: "Move to another client or My own"
/// opens the sheet a client's page opens on an item (docs/features/review.md), so an item added
/// under the wrong client is put right where the seller notices. Nothing for an item that is not
/// a client's in an account with no clients, or where the clients' screens are not there.
struct ReviewOwnerSection: View {
    let model: ReviewFlowModel
    /// The accessibility identifier of the code's tag.
    var codeIdentifier = "review.code"

    @Environment(\.clientItemSheet) private var clientItemSheet
    @State private var sheet: ItemSheet?

    /// The clients' sheet for the item, as opened.
    private struct ItemSheet: Identifiable {
        let id = UUID()
        let view: AnyView
    }

    private var canMove: Bool {
        clientItemSheet != nil && model.offersMove
    }

    var body: some View {
        Group {
            if model.owner != nil || canMove {
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    if let owner = model.owner {
                        ReviewOwnerTags(owner: owner, codeIdentifier: codeIdentifier)
                    } else if let label = model.ownershipLabel {
                        BrightTag(label, style: .plain)
                            .accessibilityIdentifier("review.owner")
                    }
                    if canMove {
                        Button("Move to another client or My own", systemImage: "arrow.left.arrow.right", action: open)
                            .buttonStyle(.listora(.tertiary, size: .compact))
                            .accessibilityIdentifier("review.move")
                    }
                }
            }
        }
        .sheet(item: $sheet) {
            Task { await model.ownerMayHaveChanged() }
        } content: { sheet in
            sheet.view
        }
    }

    private func open() {
        guard let item = model.item, let view = clientItemSheet?(.init(reviewing: item)) else { return }
        sheet = ItemSheet(view: view)
    }
}

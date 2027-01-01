import Core
import DesignSystem
import SwiftUI

/// The item's sticker for its bag, which Pack check scans at packing
/// (docs/features/pack-check.md): "Print sticker", and just after listing, an offer to print it.
struct ItemStickerSection: View {
    @Binding var offers: Bool
    let onPrint: @MainActor () -> Void

    var body: some View {
        if offers {
            Banner(
                "Print its sticker?",
                message: "Stick it on the item's bag. Scanning it when you pack makes sure the right item ships.",
                tone: .neutral,
                systemImage: "qrcode",
                action: .init("Print sticker", identifier: "item.stickerNudge") {
                    offers = false
                    onPrint()
                },
                onDismiss: { offers = false },
            )
        }
        Button("Print sticker", systemImage: "qrcode", action: onPrint)
            .buttonStyle(.listoraSecondary)
            .accessibilityIdentifier("item.printSticker")
    }
}

extension StickerRequest {
    /// The item's sticker: its client code, title, and shelf in words, its system code in the QR.
    init(_ item: Item) {
        self.init(
            sku: item.sku,
            title: item.details.title,
            locationCode: item.storageLocation?.code,
            clientCode: item.clientCode,
        )
    }
}

/// "Mark as sold", for an item that is not sold yet, and for one that reads Sold with no sale:
/// there it says what recording the sale is for.
struct MarkSoldButton: View {
    let item: Item
    @Binding var request: MarkSoldRequest?

    var body: some View {
        if item.canBeMarkedSold {
            if item.isSoldWithNoSale {
                Text("This item is sold, but Listora has no sale for it yet, so it is in none of your "
                    + "numbers. Say where it sold and for how much, and it counts.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("item.markSold.noSale")
            }
            Button("Mark as sold", systemImage: "dollarsign.circle") {
                request = MarkSoldRequest(
                    itemID: item.id,
                    sku: item.sku,
                    title: item.details.title,
                    listPriceCents: item.details.listPrice?.amountCents,
                    // Where it is for sale; for a sold item with no sale, where she marked it sold.
                    listedOn: item.listings
                        .filter { $0.status.value1 == (item.isSoldWithNoSale ? .sold : .active) }
                        .compactMap { $0.marketplace.value1?.rawValue },
                    clientCode: item.clientCode,
                )
            }
            .buttonStyle(.listoraSecondary)
            .accessibilityIdentifier("item.markSold")
        }
    }
}

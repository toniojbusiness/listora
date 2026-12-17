/// A sticker to print (docs/features/pack-check.md, "Item stickers"): an item's, which the item
/// screen and the listing flow ask for and Scan a sticker and a scan at the packing table read
/// (its QR code holds the link `listora://item/<SKU>` with the system code, which the seller
/// never reads: the sticker's words are the item's client code, when it has one); or a bin's
/// (docs/features/storage-bins.md), whose QR code holds `LISTORA-BIN:<code>`, scanned to put an
/// item in the bin. ``StickerScan`` reads them, and the item stickers printed before the link.
public struct StickerRequest: Hashable, Sendable, Identifiable {
    public enum Kind: Hashable, Sendable {
        case item
        case bin
    }

    public let kind: Kind
    /// The item's SKU, or the bin's code. An item's is for the QR code only, never shown.
    public let sku: String
    /// The code the seller sees on the item (docs/features/clients.md), when it has one.
    public let clientCode: String?
    /// The item's title, or where the bin is ("Garage shelf 3").
    public let title: String?
    /// The item's bin code, `B-12`.
    public let locationCode: String?

    public var id: String {
        kind == .bin ? "bin:\(sku)" : sku
    }

    public init(sku: String, title: String?, locationCode: String?, clientCode: String? = nil) {
        kind = .item
        self.sku = sku
        self.clientCode = clientCode
        self.title = title
        self.locationCode = locationCode
    }

    /// A bin's sticker: its code, big, and where it is.
    public init(binCode: String, label: String?) {
        kind = .bin
        sku = BinCode.normalized(binCode)
        clientCode = nil
        title = label
        locationCode = nil
    }

    /// The code printed in words on the sticker: the bin's own code, or the item's client code.
    public var printedCode: String? {
        kind == .bin ? sku : clientCode
    }

    /// What the sticker's QR code holds.
    public var code: String {
        switch kind {
        case .item: StickerScan.itemLink(sku: sku)
        case .bin: BinCode.stickerPayload(sku)
        }
    }
}

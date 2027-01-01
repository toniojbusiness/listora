import Foundation

/// What a scanned code is, for every scanner in the app (docs/features/pack-check.md, "Item
/// stickers"): an item's sticker, a bin's sticker, or something that is not a Listora sticker.
///
/// An item's sticker holds its system code, which only a scanner reads, in one of two forms:
/// `LISTORA:<SKU>` on every sticker printed before the link, and the link
/// `listora://item/<SKU>` on the ones printed since, which the iPad's own Camera also opens in
/// Listora. A bin's sticker holds `LISTORA-BIN:<code>` (``BinCode``).
public enum StickerScan: Equatable, Sendable {
    /// An item's sticker, with the item's system code.
    case item(sku: String)
    /// A bin's sticker, with the bin's code as Listora stores it.
    case bin(code: String)
    /// Anything else, as it was read: a shipping label, another app's code.
    case other(String)

    /// What an item sticker printed before the link holds, before its system code.
    public static let itemPrefix = "LISTORA:"
    /// The app's own link scheme, and the link's host for an item.
    public static let linkScheme = "listora"
    public static let itemHost = "item"

    /// What a newly printed item sticker's QR code holds: `listora://item/AJ-000184`.
    public static func itemLink(sku: String) -> String {
        "\(linkScheme)://\(itemHost)/\(sku)"
    }

    /// The same sticker as every scanner before the link read it: `LISTORA:AJ-000184`.
    public static func itemCode(sku: String) -> String {
        itemPrefix + sku
    }

    /// A scan as every reader from before the link takes it: an item's sticker as
    /// `LISTORA:<SKU>`, whichever of the two it holds, and anything else as it was read.
    public static func itemCode(scanned text: String) -> String {
        if case let .item(sku) = StickerScan(text) {
            itemCode(sku: sku)
        } else {
            text
        }
    }

    public init(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let capitals = trimmed.uppercased()
        if capitals.hasPrefix(BinCode.stickerPrefix), let code = BinCode.scanned(trimmed) {
            self = .bin(code: code)
        } else if let sku = Self.linkedSKU(in: trimmed) {
            self = .item(sku: sku)
        } else if capitals.hasPrefix(Self.itemPrefix), let sku = Self.sku(capitals.dropFirst(Self.itemPrefix.count)) {
            self = .item(sku: sku)
        } else {
            self = .other(trimmed)
        }
    }

    /// The item a link names (`listora://item/<SKU>`), as the Camera hands it to the app; nil for
    /// any other link.
    public static func itemSKU(in url: URL) -> String? {
        linkedSKU(in: url.absoluteString)
    }

    private static func linkedSKU(in text: String) -> String? {
        let start = "\(linkScheme)://\(itemHost)/"
        guard text.lowercased().hasPrefix(start) else { return nil }
        return sku(text.dropFirst(start.count))
    }

    /// A system code as Listora writes it (`AJ-000184`), in capitals; nil for anything else.
    private static func sku(_ text: some StringProtocol) -> String? {
        let code = text.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")).uppercased()
        let parts = code.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, code.count <= 32,
              (1 ... 8).contains(parts[0].count), parts[0].allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }),
              parts[1].count >= 6, parts[1].allSatisfy({ $0.isASCII && $0.isNumber })
        else { return nil }
        return code
    }
}

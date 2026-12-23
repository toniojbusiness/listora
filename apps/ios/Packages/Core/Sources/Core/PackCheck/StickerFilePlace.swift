import Foundation

/// Where an item's sticker is saved as a file (docs/features/pack-check.md, "Saving a sticker as
/// a file"): inside one folder named "Listora Stickers", a folder per client named by the letters
/// of the client's codes, and in it the code's number without its leading zeros. `JR008` is
/// `Listora Stickers/JR/8.pdf` and `TW008` is `Listora Stickers/TW/8.pdf`, so one client's sticker
/// never takes the place of another's. An item with no client code (the seller's own stock) is
/// `Listora Stickers/My stock/<its own Listora code>.pdf`.
///
/// Only the file's name is short: the sticker in the file prints the whole client code.
public struct StickerFilePlace: Hashable, Sendable {
    /// The one folder every saved sticker is in.
    public static let rootFolder = "Listora Stickers"
    /// The folder of the items that are no client's.
    public static let ownStockFolder = "My stock"
    /// The folder of a client code that is not letters and then a number. The server gives out no
    /// such code today; one it gives out later is still saved, under its whole code.
    public static let otherCodesFolder = "Other codes"

    /// The folder inside "Listora Stickers": `JR`, or "My stock".
    public let folder: String
    /// The file's name without `.pdf`: `8`, or the item's own Listora code.
    public let name: String

    /// - Parameters:
    ///   - clientCode: the code the seller sees on the item, when it has one.
    ///   - sku: the item's own Listora code, which names the file of an item with no client code.
    public init(clientCode: String?, sku: String) {
        let code = clientCode?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if code.isEmpty {
            folder = Self.ownStockFolder
            name = Self.fileSafe(sku)
            return
        }
        let letters = code.prefix { $0.isASCII && $0.isLetter }
        let digits = code.dropFirst(letters.count)
        if !letters.isEmpty, !digits.isEmpty, digits.allSatisfy({ $0.isASCII && $0.isNumber }) {
            folder = letters.uppercased()
            let number = digits.drop { $0 == "0" }
            name = number.isEmpty ? "0" : String(number)
        } else {
            folder = Self.otherCodesFolder
            name = Self.fileSafe(code)
        }
    }

    /// The place of an item's sticker.
    public init(_ sticker: StickerRequest) {
        self.init(clientCode: sticker.clientCode, sku: sticker.sku)
    }

    /// `8.pdf`; `8 (2).pdf` for the second file of that name, which holds another item's sticker.
    public func fileName(copy: Int = 1) -> String {
        copy > 1 ? "\(name) (\(copy)).pdf" : "\(name).pdf"
    }

    /// `Listora Stickers/JR/8.pdf`, as a sentence says where a sticker was saved.
    public func path(copy: Int = 1) -> String {
        "\(Self.rootFolder)/\(folder)/\(fileName(copy: copy))"
    }

    /// A name a file can have everywhere: no slash, colon, or control character, and no dot at
    /// its start (which would hide the file).
    private static func fileSafe(_ text: String) -> String {
        let cleaned = String(text.map { character -> Character in
            let isUnsafe = character == "/" || character == ":" || character == "\\"
                || character.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) }
            return isUnsafe ? "-" : character
        })
        .trimmingCharacters(in: .whitespacesAndNewlines)
        let visible = String(cleaned.drop { $0 == "." })
        return visible.isEmpty ? "sticker" : visible
    }
}

/// One item's sticker to save, read when its turn comes: a list knows an item's code and title but
/// not its bin, which the sticker prints, so the item is read first. Reading changes nothing.
public struct StickerSource: Sendable, Identifiable {
    /// The item's id.
    public let id: String
    /// What a sentence calls the item: its client code, or without one its title.
    public let name: String
    /// Reads the item and gives its sticker, exactly the one "Print sticker" prints.
    public let read: @Sendable () async throws(StickerSourceFailure) -> StickerRequest

    public init(
        id: String,
        name: String,
        read: @escaping @Sendable () async throws(StickerSourceFailure) -> StickerRequest,
    ) {
        self.id = id
        self.name = name
        self.read = read
    }
}

/// Why an item's sticker could not be read, in a sentence the seller can be shown.
public struct StickerSourceFailure: Error, Equatable, Sendable {
    public let message: String

    public init(message: String) {
        self.message = message
    }
}

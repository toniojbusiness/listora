import Foundation

/// How a screen names an item to the seller (docs/features/clients.md): by its title, and without
/// one by its client code (`JR044`), the only code the seller sees. The system code (`sku`) is for
/// machine work and is never part of a name.
public enum ItemName {
    /// What an item without a title or a client code is called.
    public static let untitled = "Untitled item"

    /// The item's title; without one, its client code; without either, "Untitled item".
    public static func display(title: String?, clientCode: String?) -> String {
        let title = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !title.isEmpty {
            return title
        }
        return clientCode ?? untitled
    }

    /// The item's title where its client code is shown beside it, as a tag on its card or its
    /// row; without a title, "Untitled item", so the code is not said twice.
    public static func besideCode(title: String?) -> String {
        display(title: title, clientCode: nil)
    }

    /// A line's parts joined with a middle dot, leaving out the ones the item does not have:
    /// `JR044 · Listed`, or `Listed` for an item without a client code.
    public static func line(_ parts: String?...) -> String {
        parts.compactMap { part in
            guard let part, !part.isEmpty else { return nil }
            return part
        }
        .joined(separator: " · ")
    }
}

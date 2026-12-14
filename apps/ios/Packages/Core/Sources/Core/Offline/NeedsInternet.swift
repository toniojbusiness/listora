import Foundation

/// What a screen says, in plain words, about something the seller cannot start with no
/// connection (docs/features/offline.md): looking things up and adding items work offline;
/// anything that changes what the server or a marketplace holds needs the internet. One wording
/// for every feature, so the seller reads the same sentence wherever it stops her.
public enum NeedsInternet {
    /// "Posting to a marketplace needs the internet. Try again once you're back online."
    public static func message(for action: String) -> String {
        "\(action) needs the internet. Try again once you're back online."
    }

    /// Listing, relisting, ending, or changing a listing on a marketplace.
    public static let posting = message(for: "Posting to a marketplace")
    /// Marking a client's statement paid, or undoing it.
    public static let markingPaid = message(for: "Marking a statement paid")
    /// Anything else that saves a change on the server.
    public static let saving = message(for: "Saving a change")
    /// Under a saved copy of a screen whose changes all need the server: what cannot be done
    /// from it, said before the seller tries.
    public static let changes = "Posting and other changes need the internet."
}

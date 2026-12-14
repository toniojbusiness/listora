import Foundation

/// The rules for the password that locks a full backup (docs/features/backups.md).
///
/// The password is the seller's to choose. The rules exist so that it opens the backup in any
/// unzip app on any computer: unzip apps disagree on how to read a password with accents or
/// emoji, so only the characters of the English keyboard are taken, and a space at either end,
/// which nobody sees, is refused. Listora cannot recover a password, so the screen asks for it
/// twice.
enum BackupPassword {
    static let minimumLength = 8
    static let maximumLength = 64

    /// What is wrong with a password, in a sentence for the seller; nil when it can be used.
    static func problem(with password: String) -> String? {
        if password.count < minimumLength {
            return "Use at least \(minimumLength) characters."
        }
        if password.count > maximumLength {
            return "Use at most \(maximumLength) characters."
        }
        if !password.unicodeScalars.allSatisfy({ $0.value >= 0x20 && $0.value <= 0x7E }) {
            return "Use only letters, numbers, spaces, and symbols on the English keyboard, "
                + "so the password works in every unzip app."
        }
        if password.hasPrefix(" ") || password.hasSuffix(" ") {
            return "Don't start or end the password with a space."
        }
        return nil
    }

    /// What is wrong with the password typed again; nil when it matches or nothing was typed yet.
    static func confirmationProblem(password: String, again: String) -> String? {
        again.isEmpty || again == password ? nil : "The two passwords don't match."
    }

    /// Whether the two fields hold one usable password.
    static func isAccepted(password: String, again: String) -> Bool {
        problem(with: password) == nil && password == again
    }
}

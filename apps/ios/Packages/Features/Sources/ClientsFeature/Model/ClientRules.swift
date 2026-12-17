import Foundation

/// What a typed value is once checked: the value as it is stored, or why it cannot be saved, in
/// words to show under its field.
public enum Checked<Value: Equatable & Sendable>: Equatable, Sendable {
    case valid(Value)
    case invalid(String)

    public var value: Value? {
        if case let .valid(value) = self {
            value
        } else {
            nil
        }
    }

    public var message: String? {
        if case let .invalid(message) = self {
            message
        } else {
            nil
        }
    }
}

/// The words a client is kept by, checked the way the server checks them
/// (`apps/api/src/clients/letters.ts`), so the seller reads what is wrong under the field it is
/// wrong in. The server only says that a field is invalid, and it stays the last word: a value
/// that passes here and is refused there shows the server's own message.
public enum ClientRules {
    public static let maxNameLength = 120
    public static let maxPhoneLength = 32
    public static let maxEmailLength = 254
    public static let maxPayoutLabelLength = 40
    public static let maxPayoutHandleLength = 80
    /// The highest number a code can have: JR999999.
    public static let maxCodeNumber = 999_999

    /// Text as stored: trimmed, single spaces, and nil when blank.
    public static func tidy(_ raw: String) -> String? {
        let text = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return text.isEmpty ? nil : text
    }

    public static func name(_ raw: String) -> Checked<String> {
        guard let name = tidy(raw) else { return .invalid("Type the client's name.") }
        guard name.count <= maxNameLength else {
            return .invalid("Keep the name to \(maxNameLength) characters.")
        }
        return .valid(name)
    }

    /// Code letters as stored: 2 to 4 capitals.
    public static func letters(_ raw: String) -> Checked<String> {
        let letters = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard (2 ... 4).contains(letters.count), letters.allSatisfy(isCapital) else {
            return .invalid("Use 2 to 4 letters, such as JR.")
        }
        return .valid(letters)
    }

    /// A phone number as typed, when it could be one; blank means none.
    public static func phone(_ raw: String) -> Checked<String?> {
        guard let phone = tidy(raw) else { return .valid(nil) }
        let allowed = phone.allSatisfy { isDigit($0) || " +().-".contains($0) }
        guard phone.count <= maxPhoneLength, allowed, phone.contains(where: isDigit) else {
            return .invalid("Type a phone number: digits, spaces, and + - ( ) .")
        }
        return .valid(phone)
    }

    /// An email address, when it could be one; blank means none.
    public static func email(_ raw: String) -> Checked<String?> {
        let email = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !email.isEmpty else { return .valid(nil) }
        guard email.count <= maxEmailLength, looksLikeEmail(email) else {
            return .invalid("Type an email address, such as jane@example.com.")
        }
        return .valid(email)
    }

    /// How the client is paid; a blank label means none, and a handle needs a label.
    public static func payout(label rawLabel: String, handle rawHandle: String) -> Checked<ClientPayout?> {
        let handle = tidy(rawHandle)
        guard let label = tidy(rawLabel) else {
            return handle == nil ? .valid(nil) : .invalid("Say how they are paid, such as Venmo, before the handle.")
        }
        guard label.count <= maxPayoutLabelLength else {
            return .invalid("Keep the payout method to \(maxPayoutLabelLength) characters.")
        }
        if let handle, handle.count > maxPayoutHandleLength {
            return .invalid("Keep the handle to \(maxPayoutHandleLength) characters.")
        }
        return .valid(ClientPayout(label: label, handle: handle))
    }

    /// A code written the one way: the letters, then the number with at least three digits
    /// (JR044, JR1000).
    public static func formatCode(letters: String, number: Int) -> String {
        let digits = String(number)
        return letters + String(repeating: "0", count: max(0, 3 - digits.count)) + digits
    }

    /// A code as the seller typed it, stored the one way: `jr 44`, `JR-044`, and `JR0044` are
    /// all `JR044`. `letters` are the client's; a code in other letters is not this client's.
    public static func typedCode(_ raw: String, letters: String) -> Checked<String> {
        let example = formatCode(letters: letters, number: 44)
        let typed = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let typedLetters = typed.prefix(while: isCapital)
        let digits = typed.dropFirst(typedLetters.count).drop { $0.isWhitespace || $0 == "-" }
        guard (2 ... 4).contains(typedLetters.count), (1 ... 9).contains(digits.count), digits.allSatisfy(isDigit)
        else {
            return .invalid("Type letters and a number, such as \(example).")
        }
        guard typedLetters == letters else {
            return .invalid("This client's codes start with \(letters), such as \(example).")
        }
        guard let number = Int(digits), (1 ... maxCodeNumber).contains(number) else {
            return .invalid("Use a number from 1 to \(maxCodeNumber), such as \(example).")
        }
        return .valid(formatCode(letters: letters, number: number))
    }

    /// The code a client's codes are to go on from, as the seller typed it in Edit client: a code
    /// in the client's letters, or the number alone (`15` is `JR015`). Left empty, the next code
    /// follows the highest code on the client's items, which is no code to send.
    public static func nextCode(_ raw: String, letters: String) -> Checked<String?> {
        let typed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty else { return .valid(nil) }
        switch typedCode(typed.allSatisfy(isDigit) ? letters + typed : typed, letters: letters) {
        case let .valid(code): return .valid(code)
        case let .invalid(message): return .invalid(message)
        }
    }

    private static func isCapital(_ character: Character) -> Bool {
        character.isASCII && character.isUppercase && character.isLetter
    }

    private static func isDigit(_ character: Character) -> Bool {
        character.isASCII && character.isNumber
    }

    /// Something, an at sign, something, a dot, something, with no spaces and one at sign.
    private static func looksLikeEmail(_ email: String) -> Bool {
        guard !email.contains(where: \.isWhitespace) else { return false }
        let parts = email.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2, !parts[0].isEmpty else { return false }
        let domain = parts[1].split(separator: ".", omittingEmptySubsequences: false)
        guard domain.count >= 2, let last = domain.last, !last.isEmpty else { return false }
        // The server's pattern needs one dot with something on both sides of it.
        return !domain.dropLast().joined(separator: ".").isEmpty
    }
}

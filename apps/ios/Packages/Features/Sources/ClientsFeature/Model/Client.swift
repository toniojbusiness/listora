import Core
import DesignSystem
import Foundation

/// When a client wants to hear how their items are doing.
public enum ClientUpdateCadence: Hashable, Sendable {
    case weekly
    /// Once, before the seller pays them for the month.
    case beforePayday
    /// A choice added after this build; it shows as sent and is kept until the seller picks.
    case other(String)

    /// The choices a seller can pick.
    public static let choices: [ClientUpdateCadence] = [.weekly, .beforePayday]

    public var title: String {
        switch self {
        case .weekly: "Every week"
        case .beforePayday: "Before payday"
        case let .other(name): name
        }
    }
}

/// How a client is paid: a label such as Venmo and a short handle. A note for the seller, who
/// pays by hand; never an account, card, or routing number.
public struct ClientPayout: Equatable, Sendable {
    public let label: String
    public let handle: String?

    public init(label: String, handle: String? = nil) {
        self.label = label
        self.handle = handle
    }

    /// "Venmo @jane-roe", or the label alone.
    public var summary: String {
        handle.map { "\(label) \($0)" } ?? label
    }
}

/// A person whose items the seller sells for them (docs/features/clients.md).
public struct Client: Equatable, Identifiable, Sendable {
    public let id: String
    /// Theirs for good and never reused: "Client 1".
    public let number: Int
    public let name: String
    /// The capitals their items' codes start with: "JR" in JR044.
    public let codeLetters: String
    /// The name of their color as the server sent it; see ``color``.
    public let colorName: String
    public let phone: String?
    public let email: String?
    public let updateCadence: ClientUpdateCadence
    public let payout: ClientPayout?
    /// Every item of theirs in Listora, sold ones included.
    public let itemCount: Int
    /// Their items as two numbers, in the server's words: "8 for sale, 4 sold". Shown as given
    /// where the app used to count every item; nil from a server that sends none.
    public let itemsNote: String?
    /// The code their next item takes: "JR045".
    public let nextCode: String
    /// The code the seller set their next code to; nil while it follows the highest code on
    /// their items. ``nextCode`` differs from it when that code is in use.
    public let nextCodeSet: String?
    /// The server's sentence beside the next code, when codes in use were passed over to reach
    /// it: "JR015 to JR020 are already in use, so the next code is JR021."
    public let nextCodeNote: String?
    /// The server's sentence about the day their sales count from, when one was set: "This
    /// client's sales count from December 1, 2026. Earlier sales stay yours."
    public let salesNote: String?

    public init(
        id: String,
        number: Int,
        name: String,
        codeLetters: String,
        colorName: String,
        phone: String? = nil,
        email: String? = nil,
        updateCadence: ClientUpdateCadence = .beforePayday,
        payout: ClientPayout? = nil,
        itemCount: Int = 0,
        itemsNote: String? = nil,
        nextCode: String,
        nextCodeSet: String? = nil,
        nextCodeNote: String? = nil,
        salesNote: String? = nil,
    ) {
        self.id = id
        self.number = number
        self.name = name
        self.codeLetters = codeLetters
        self.colorName = colorName
        self.phone = phone
        self.email = email
        self.updateCadence = updateCadence
        self.payout = payout
        self.itemCount = itemCount
        self.itemsNote = itemsNote
        self.nextCode = nextCode
        self.nextCodeSet = nextCodeSet
        self.nextCodeNote = nextCodeNote
        self.salesNote = salesNote
    }

    /// The client as the shell and the page's sections know them: nothing private.
    public var reference: ClientReference {
        ClientReference(id: id, number: number, name: name, codeLetters: codeLetters, colorName: colorName)
    }

    /// Their color; a shade this build does not know falls back to the one for their number.
    public var color: ClientColor {
        ClientColor.named(colorName, clientNumber: number)
    }
}

extension ClientReference {
    /// The client's color in this build's set.
    var color: ClientColor {
        ClientColor.named(colorName, clientNumber: number)
    }
}

/// Every client of the account, by number, and how many items are not a client's.
public struct ClientDirectory: Equatable, Sendable {
    public let clients: [Client]
    /// Items waiting under "To sort"; the section hides at 0.
    public let unsortedItemCount: Int
    /// The seller's own items.
    public let ownItemCount: Int

    public init(clients: [Client], unsortedItemCount: Int, ownItemCount: Int) {
        self.clients = clients
        self.unsortedItemCount = unsortedItemCount
        self.ownItemCount = ownItemCount
    }
}

/// A client's details as the seller saves them, each already checked and stored one way
/// (``ClientRules``). Saving sends them as a whole: a phone, email, or payout left out is cleared.
public struct ClientDetails: Equatable, Sendable {
    public var name: String
    public var codeLetters: String
    public var color: ClientColor
    public var phone: String?
    public var email: String?
    public var updateCadence: ClientUpdateCadence
    public var payout: ClientPayout?

    public init(
        name: String,
        codeLetters: String,
        color: ClientColor,
        phone: String? = nil,
        email: String? = nil,
        updateCadence: ClientUpdateCadence = .beforePayday,
        payout: ClientPayout? = nil,
    ) {
        self.name = name
        self.codeLetters = codeLetters
        self.color = color
        self.phone = phone
        self.email = email
        self.updateCadence = updateCadence
        self.payout = payout
    }
}

/// Code letters the server offers for a new client's name.
public struct ClientLettersSuggestion: Equatable, Sendable {
    /// The name's initials; nil when the name has no two letters to take.
    public let initials: String?
    /// Letters no client has: the initials, or the initials with one more letter.
    public let letters: String

    public init(initials: String?, letters: String) {
        self.initials = initials
        self.letters = letters
    }

    /// True when another client already has the initials, so a letter was added.
    public var initialsAreTaken: Bool {
        initials.map { $0 != letters } ?? false
    }
}

import APIClient
import DesignSystem
import Foundation
import Observation

/// Adding a client, or editing one: the name, the letters their codes start with, their color,
/// how to reach them, when they want updates, and how they are paid. The letters are suggested
/// from the name until the seller types their own, and letters another client has are warned
/// about as they are typed. Editing a client also has their next code: the code their codes go
/// on from, which the seller can set herself or leave to follow the highest code on their items
/// (docs/features/clients.md, "A next code the seller set"). Nothing is saved until Save.
@MainActor
@Observable
public final class ClientEditorModel: Identifiable {
    nonisolated public let id = UUID()
    /// The client being edited; nil while adding one.
    public let editing: Client?
    public var name: String
    public private(set) var letters: String
    public var color: ClientColor
    public var phone: String
    public var email: String
    public var updateCadence: ClientUpdateCadence
    public var payoutLabel: String
    public var payoutHandle: String
    /// The code she set the next code to, as typed; empty while it follows their items.
    public var nextCode: String

    public private(set) var isSaving = false
    public private(set) var isDeleting = false
    /// Why the last save or delete failed, safe to show; nothing changed then.
    public private(set) var failure: String?
    /// The letters the server offered for the name, while adding a client.
    public private(set) var suggestion: ClientLettersSuggestion?

    private let directory: ClientDirectoryModel
    private let service: any ClientsService
    /// The seller typed letters of their own, so the name no longer changes them.
    private var lettersAreTyped = false
    /// A save was tried, so what is wrong shows under each field.
    private var showsErrors = false
    /// The server's word that the letters are taken, for the letters it was said about.
    private var refusedLetters: (letters: String, message: String)?
    /// The key of the create being tried, kept for a retry of the same details.
    private var createAttempt: (details: ClientDetails, key: String)?

    public init(client: Client?, directory: ClientDirectoryModel, service: any ClientsService) {
        editing = client
        self.directory = directory
        self.service = service
        name = client?.name ?? ""
        letters = client?.codeLetters ?? ""
        color = client?.color ?? Self.leastUsedColor(among: directory.clients)
        phone = client?.phone ?? ""
        email = client?.email ?? ""
        updateCadence = client?.updateCadence ?? .beforePayday
        payoutLabel = client?.payout?.label ?? ""
        payoutHandle = client?.payout?.handle ?? ""
        nextCode = client?.nextCodeSet ?? ""
    }

    public var isNew: Bool {
        editing == nil
    }

    /// "New client", or "Client 1".
    public var title: String {
        editing?.reference.label ?? "New client"
    }

    /// The color a new client starts with: the shade the fewest clients have, as the server
    /// would pick, the first of the suggestion order among equals.
    static func leastUsedColor(among clients: [Client]) -> ClientColor {
        let used = Dictionary(grouping: clients, by: \.color).mapValues(\.count)
        return ClientColor.suggestionOrder.enumerated().min { left, right in
            let (first, second) = (used[left.element] ?? 0, used[right.element] ?? 0)
            return first == second ? left.offset < right.offset : first < second
        }?.element ?? .magenta
    }

    // MARK: Letters

    /// The seller typed in the letters field: capitals only, and theirs from now on.
    public func typeLetters(_ typed: String) {
        letters = String(typed.uppercased().filter { $0.isASCII && $0.isLetter }.prefix(4))
        lettersAreTyped = true
    }

    /// Asks the server for letters to offer for the name, while adding a client whose letters
    /// the seller has not typed. A name with nothing to suggest from, or no answer, changes
    /// nothing: the seller types the letters.
    public func suggestLetters() async {
        guard isNew, !lettersAreTyped, let asked = ClientRules.name(name).value,
              let offered = try? await service.suggestedLetters(forName: asked) else { return }
        // The name moved on, or the seller typed letters, while the answer was on its way.
        guard !lettersAreTyped, ClientRules.name(name).value == asked else { return }
        suggestion = offered
        letters = offered.letters
    }

    /// The other client who has these letters, if any.
    public var clientWithSameLetters: Client? {
        guard let typed = ClientRules.letters(letters).value else { return nil }
        return directory.clients.first { $0.id != editing?.id && $0.codeLetters.uppercased() == typed }
    }

    /// The warning under the letters field: another client has them. It shows as they are typed,
    /// and again if the server says so at Save (a client added on another device).
    public var lettersClash: String? {
        if let other = clientWithSameLetters {
            return "\(other.reference.label) already has the letters \(other.codeLetters). "
                + "Add a letter to tell them apart."
        }
        if let refusedLetters, refusedLetters.letters == ClientRules.letters(letters).value {
            return refusedLetters.message
        }
        return nil
    }

    /// What the letters field says under it when nothing is wrong.
    public var lettersHint: String {
        let typed = ClientRules.letters(letters).value
        if let editing, let typed, typed != editing.codeLetters, editing.itemCount > 0 {
            return "Codes already on items stay. New ones start with \(typed)."
        }
        if isNew, let suggestion, suggestion.initialsAreTaken, typed == suggestion.letters,
           let initials = suggestion.initials
        {
            return "Another client has \(initials), so \(suggestion.letters) is suggested. "
                + "Codes will read \(ClientRules.formatCode(letters: suggestion.letters, number: 1))."
        }
        if let typed {
            return "Codes will read \(ClientRules.formatCode(letters: typed, number: 1)), "
                + "\(ClientRules.formatCode(letters: typed, number: 2)), and so on."
        }
        return "2 to 4 letters, usually the initials."
    }

    // MARK: Next code

    /// The next code as typed, checked in the letters as they will be saved.
    private var nextCodeCheck: Checked<String?> {
        ClientRules.nextCode(nextCode, letters: ClientRules.letters(letters).value ?? editing?.codeLetters ?? "")
    }

    /// True when Save has a next code to set or to take away.
    private var nextCodeChanged: Bool {
        guard let editing else { return false }
        guard case let .valid(typed) = nextCodeCheck else { return true }
        return typed != editing.nextCodeSet
    }

    public var nextCodeError: String? {
        showsErrors ? nextCodeCheck.message : nil
    }

    /// What the next code field says under it: the code the next item takes, and what typing a
    /// code or clearing the field does. Nil while adding a client, who has no field.
    public var nextCodeHint: String? {
        guard let editing, case let .valid(typed) = nextCodeCheck else { return nil }
        let takes = editing.nextCodeNote ?? "The next item takes \(editing.nextCode)."
        guard let typed else {
            let follows = editing.nextCodeSet == nil
                ? takes
                : "The next code will follow the highest code on their items again."
            return "\(follows) Type a code to go on from it instead."
        }
        if typed == editing.nextCodeSet {
            return "\(takes) Clear this to follow the highest code on their items again."
        }
        return "The next item takes \(typed), or the first code after it that is not in use. "
            + "No item's code changes."
    }

    // MARK: Checks

    public var nameError: String? {
        showsErrors ? ClientRules.name(name).message : nil
    }

    public var lettersError: String? {
        showsErrors ? ClientRules.letters(letters).message : nil
    }

    public var phoneError: String? {
        showsErrors ? ClientRules.phone(phone).message : nil
    }

    public var emailError: String? {
        showsErrors ? ClientRules.email(email).message : nil
    }

    public var payoutError: String? {
        showsErrors ? ClientRules.payout(label: payoutLabel, handle: payoutHandle).message : nil
    }

    /// The details as they would be saved; nil while something is wrong or the letters clash.
    public var details: ClientDetails? {
        guard let name = ClientRules.name(name).value,
              let letters = ClientRules.letters(letters).value,
              let phone = ClientRules.phone(phone).value,
              let email = ClientRules.email(email).value,
              let payout = ClientRules.payout(label: payoutLabel, handle: payoutHandle).value,
              clientWithSameLetters == nil
        else { return nil }
        return ClientDetails(
            name: name,
            codeLetters: letters,
            color: color,
            phone: phone,
            email: email,
            updateCadence: updateCadence,
            payout: payout,
        )
    }

    /// True when the fields or the next code differ from the client as saved; always while
    /// adding one.
    public var hasChanges: Bool {
        detailsChanged || nextCodeChanged
    }

    /// True when the details differ from the client as saved; always while adding one.
    private var detailsChanged: Bool {
        guard let editing else { return true }
        let saved = ClientDetails(
            name: editing.name,
            codeLetters: editing.codeLetters,
            color: editing.color,
            phone: editing.phone,
            email: editing.email,
            updateCadence: editing.updateCadence,
            payout: editing.payout,
        )
        return details != saved
    }

    public var canSave: Bool {
        hasChanges && !isSaving && !isDeleting
    }

    // MARK: Saving

    /// Saves the client; true once the server has them. What is wrong shows under its field, and
    /// letters the server says are taken show as the clash they are.
    public func save() async -> Bool {
        showsErrors = true
        failure = nil
        guard canSave, let details, case let .valid(typedNextCode) = nextCodeCheck else { return false }
        isSaving = true
        defer { isSaving = false }
        do {
            if let editing {
                if detailsChanged {
                    try await directory.saved(service.replace(clientID: editing.id, with: details))
                }
                // The next code is its own call: saving the details never changes it.
                if nextCodeChanged {
                    try await directory.saved(service.setNextCode(clientID: editing.id, to: typedNextCode))
                }
            } else {
                try await directory.saved(service.create(details, idempotencyKey: createKey(for: details)))
            }
            return true
        } catch {
            if error.code == "already_exists" {
                refusedLetters = (details.codeLetters, error.message)
            } else {
                failure = error.message
            }
            return false
        }
    }

    /// One key per set of details: a retry of the same create is the same request, and changed
    /// details are a new one.
    private func createKey(for details: ClientDetails) -> String {
        if let createAttempt, createAttempt.details == details {
            return createAttempt.key
        }
        let key = UUID().uuidString
        createAttempt = (details, key)
        return key
    }

    /// Why this client cannot be deleted, or nil when they can: only a client with no items goes.
    public var deleteBlockedReason: String? {
        guard let editing, editing.itemCount > 0 else { return nil }
        let items = editing.itemCount == 1 ? "1 item" : "\(editing.itemCount) items"
        return "\(editing.reference.label) still has \(items). Move them to another client or to My own first."
    }

    /// Deletes the client; true once they are gone. Their number is never given out again.
    public func delete() async -> Bool {
        guard let editing, deleteBlockedReason == nil, !isSaving, !isDeleting else { return false }
        isDeleting = true
        failure = nil
        defer { isDeleting = false }
        do {
            try await service.delete(clientID: editing.id)
            directory.deleted(clientID: editing.id)
            return true
        } catch {
            failure = error.message
            return false
        }
    }
}

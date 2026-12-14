import APIClient
import DesignSystem
import Foundation
import Observation

/// Adding a client, or editing one: the name, the letters their codes start with, their color,
/// how to reach them, when they want updates, and how they are paid. The letters are suggested
/// from the name until the seller types their own, and letters another client has are warned
/// about as they are typed. Nothing is saved until Save.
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

    /// True when the fields differ from the client as saved; always while adding one.
    public var hasChanges: Bool {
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
        guard canSave, let details else { return false }
        isSaving = true
        defer { isSaving = false }
        do {
            let saved: Client = if let editing {
                try await service.replace(clientID: editing.id, with: details)
            } else {
                try await service.create(details, idempotencyKey: createKey(for: details))
            }
            directory.saved(saved)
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

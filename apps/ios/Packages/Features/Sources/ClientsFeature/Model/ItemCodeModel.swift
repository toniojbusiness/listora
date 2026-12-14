import APIClient
import Foundation
import Observation

/// One item's code, as the seller gives it: the client's next code, or the code they already
/// wrote down, typed by hand. A typed code is read the one way (`jr 44` is JR044) and must be in
/// the client's letters; a code another item has is refused by the server, and its warning shows
/// under the field.
@MainActor
@Observable
public final class ItemCodeModel: Identifiable {
    /// The item's id.
    nonisolated public let id: String
    public private(set) var item: ClientItem
    private let owner: Client
    /// What the seller typed.
    public var text: String
    public private(set) var isSaving = false
    /// Why the code was not saved, safe to show: another item has it (``clash``), or the server
    /// could not be reached.
    public private(set) var failure: String?
    /// The failure is the server's word that another item has the code.
    private var failureIsClash = false

    private let directory: ClientDirectoryModel
    private let service: any ClientsService
    /// The text the failure is about; typing something else clears it.
    private var failedText: String?

    public init(item: ClientItem, client: Client, directory: ClientDirectoryModel, service: any ClientsService) {
        id = item.id
        self.item = item
        owner = client
        self.directory = directory
        self.service = service
        text = item.code ?? ""
    }

    /// The client whose item it is, as they are now: their letters, and the code their next
    /// item takes.
    public var client: Client {
        directory.client(id: owner.id) ?? owner
    }

    /// Shows the item as the server has it now (a code given with others, in one call).
    func adopt(_ latest: ClientItem) {
        item = latest
        text = latest.code ?? text
        failure = nil
    }

    /// The typed code as it would be stored, or why it cannot be.
    public var typed: Checked<String> {
        ClientRules.typedCode(text, letters: client.codeLetters)
    }

    private var isBlank: Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The warning that another item already has the typed code. It goes once the seller types
    /// something else.
    public var clash: String? {
        failureIsClash && failedText == text ? failure : nil
    }

    /// What shows under the field in the danger color: why this text could not be saved just
    /// now, or what is wrong with the text itself once there is some.
    public var error: String? {
        if let failure, failedText == text {
            return failureIsClash ? nil : failure
        }
        return isBlank ? nil : typed.message
    }

    /// What shows under the field otherwise: how the code will be stored, when that differs from
    /// what was typed.
    public var hint: String? {
        guard let code = typed.value, code != text else { return nil }
        return code == item.code ? nil : "Saves as \(code)."
    }

    /// A code to save: one that reads right and is not the one the item has.
    public var canSave: Bool {
        guard let code = typed.value else { return false }
        return code != item.code && !isSaving
    }

    /// Only an item without a code can take the next one: an item that has one keeps it.
    public var canTakeNext: Bool {
        item.code == nil && !isSaving
    }

    /// Saves the typed code; true once the server has it.
    public func save() async -> Bool {
        guard canSave, let code = typed.value else { return false }
        return await send(code)
    }

    /// Gives the item its client's next code; true once the server has it.
    public func takeNext() async -> Bool {
        guard canTakeNext else { return false }
        return await send(nil)
    }

    private func send(_ code: String?) async -> Bool {
        isSaving = true
        failure = nil
        let sent = text
        defer { isSaving = false }
        do {
            let saved = try await service.setCode(itemID: item.id, code: code)
            item = item.withCode(saved)
            text = saved
            await directory.itemsChanged()
            return true
        } catch {
            failure = error.message
            failureIsClash = error.code == "already_exists"
            failedText = sent
            return false
        }
    }
}

extension ClientItem {
    /// The same item with the code the server just gave it.
    func withCode(_ code: String) -> ClientItem {
        ClientItem(
            id: id,
            title: title,
            status: status,
            priceCents: priceCents,
            currency: currency,
            thumbnailURL: thumbnailURL,
            photoURL: photoURL,
            photoAspectRatio: photoAspectRatio,
            ownership: ownership,
            client: client,
            code: code,
            returnedOn: returnedOn,
        )
    }
}

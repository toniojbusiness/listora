import APIClient
import Core
import Foundation
@testable import ClientsFeature

/// The clients API as the models see it, kept in memory and behaving as the server does
/// (docs/features/clients.md): numbers never reused, letters unique, a client's codes handed out
/// in order, a typed code another item has refused, and an item that changes hands losing its
/// code. Every client and item here is invented.
final class FakeClientsService: ClientsService, @unchecked Sendable {
    private(set) var clients: [Client] = []
    private(set) var items: [ClientItem] = []
    private var nextClientNumber = 1
    private var nextCodeNumbers: [String: Int] = [:]

    /// Items a page of `items` holds.
    var pageSize = ClientsLimits.pageSize
    var directoryFailure: APIFailure?
    /// False answers the clients as a server (or a copy saved on the device) from before the
    /// two numbers did: with no `itemsNote`.
    var sendsItemsNote = true
    var itemsFailure: APIFailure?
    var saveFailure: APIFailure?
    var codeFailure: APIFailure?
    /// The move call (1 for the first) that fails, with what it fails with.
    var moveFailure: (call: Int, failure: APIFailure)?
    /// Runs inside `directory`, after it read and before it answers: a test changes the world
    /// mid-read with it, one call at a time (the fake is not made for calls that overlap).
    var duringDirectory: (@Sendable () async -> Void)?
    /// Runs inside `suggestedLetters`, before it answers.
    var duringSuggestion: (@Sendable () async -> Void)?

    private(set) var directoryCalls = 0
    private(set) var itemsCalls = 0
    /// The filter of each `items` call.
    private(set) var itemsFilters: [ClientItemsFilter] = []
    private(set) var createKeys: [String] = []
    private(set) var replaced: [ClientDetails] = []
    private(set) var moves: [Move] = []
    private(set) var codesSet: [(itemID: String, code: String?)] = []
    /// Each `setNextCode` call: the client, and the code typed (nil to follow the items again).
    fileprivate(set) var nextCodesSet: [(clientID: String, code: String?)] = []
    /// The code each client's next code was set to.
    fileprivate var nextCodeSet: [String: String] = [:]
    var nextCodeFailure: APIFailure?
    private(set) var suggestionsAsked: [String] = []
    /// The clients' signed agreements, which have a fake of their own.
    let agreements = FakeAgreementService()

    /// One call of `move`.
    struct Move {
        let ids: [String]
        let destination: ItemDestination
        let assignCodes: Bool
    }

    static func failure(_ status: Int, _ code: String, _ message: String) -> APIFailure {
        APIFailure(statusCode: status, code: code, message: message, retryable: false)
    }

    static let offline = APIFailure.networkUnavailable

    // MARK: Seeding

    @discardableResult
    func seedClient(_ name: String, letters: String, color: String = "magenta") -> Client {
        let client = Client(
            id: "client-\(nextClientNumber)",
            number: nextClientNumber,
            name: name,
            codeLetters: letters,
            colorName: color,
            nextCode: ClientRules.formatCode(letters: letters, number: 1),
        )
        nextClientNumber += 1
        clients.append(client)
        return client
    }

    /// Adds an item, the newest first as the server lists them. A client's item with `coded`
    /// takes that client's next code.
    @discardableResult
    func seedItem(
        _ title: String,
        owner: ItemDestination? = nil,
        coded: Bool = true,
        status: String = "ready",
    ) -> ClientItem {
        var item = ClientItem(id: "item-\(items.count + 1)", title: title, status: status, priceCents: 1200)
        switch owner {
        case let .client(id):
            item = owned(item, by: id, code: coded ? takeNextCode(of: id) : nil)
        case .own:
            item = ClientItem(id: item.id, title: title, status: status, priceCents: 1200, ownership: .own)
        case nil:
            break
        }
        items.insert(item, at: 0)
        return item
    }

    func item(_ id: String) -> ClientItem? {
        items.first { $0.id == id }
    }

    // MARK: ClientsService

    func directory() async throws(APIFailure) -> ClientDirectory {
        directoryCalls += 1
        // Read before `duringDirectory` runs: an answer on its way is as old as its read, so a
        // change made meanwhile is not in it.
        let answer = ClientDirectory(
            clients: clients.map(current),
            unsortedItemCount: items.count { $0.ownership == .unsorted },
            ownItemCount: items.count { $0.ownership == .own },
        )
        await duringDirectory?()
        if let directoryFailure {
            throw directoryFailure
        }
        return answer
    }

    func create(_ details: ClientDetails, idempotencyKey: String) async throws(APIFailure) -> Client {
        createKeys.append(idempotencyKey)
        try checkSave(details, except: nil)
        let client = seedClient(details.name, letters: details.codeLetters)
        return store(details, as: client)
    }

    func replace(clientID: String, with details: ClientDetails) async throws(APIFailure) -> Client {
        replaced.append(details)
        guard let client = clients.first(where: { $0.id == clientID }) else {
            throw Self.failure(404, "not_found", "Client was not found.")
        }
        try checkSave(details, except: clientID)
        return store(details, as: client)
    }

    func delete(clientID: String) async throws(APIFailure) {
        guard let client = clients.first(where: { $0.id == clientID }) else {
            throw Self.failure(404, "not_found", "Client was not found.")
        }
        let count = items.count { $0.client?.id == clientID }
        guard count == 0 else {
            throw Self.failure(
                409,
                "invalid_state_transition",
                "Client \(client.number) still has \(count) items. Move them to another client or to your own first.",
            )
        }
        clients.removeAll { $0.id == clientID }
    }

    func suggestedLetters(forName name: String) async throws(APIFailure) -> ClientLettersSuggestion {
        suggestionsAsked.append(name)
        await duringSuggestion?()
        let words = name.uppercased().split(separator: " ").map { $0.filter(\.isLetter) }.filter { !$0.isEmpty }
        guard let first = words.first, let last = words.last else {
            return ClientLettersSuggestion(initials: nil, letters: "CL")
        }
        let initials = words.count == 1 ? String(first.prefix(2)) : "\(first.prefix(1))\(last.prefix(1))"
        let taken = Set(clients.map(\.codeLetters))
        guard taken.contains(initials) else {
            return ClientLettersSuggestion(initials: initials, letters: initials)
        }
        let extra = (last.dropFirst().map(String.init) + ["X", "Y", "Z"]).first { !taken.contains(initials + $0) }
        return ClientLettersSuggestion(initials: initials, letters: initials + (extra ?? "Q"))
    }

    func items(_ filter: ClientItemsFilter, cursor: String?) async throws(APIFailure) -> ClientItemPage {
        itemsCalls += 1
        itemsFilters.append(filter)
        if let itemsFailure {
            throw itemsFailure
        }
        let matching = Self.sorted(items.filter { ClientItemsModel.belongs($0, to: filter) }, for: filter)
        let start = cursor.flatMap(Int.init) ?? 0
        let end = min(start + pageSize, matching.count)
        return ClientItemPage(items: Array(matching[start ..< end]), nextCursor: end < matching.count ? "\(end)" : nil)
    }

    func move(
        itemIDs: [String],
        to destination: ItemDestination,
        assignCodes: Bool,
        idempotencyKey _: String,
    ) async throws(APIFailure) -> [ClientItem] {
        moves.append(Move(ids: itemIDs, destination: destination, assignCodes: assignCodes))
        if let moveFailure, moveFailure.call == moves.count {
            throw moveFailure.failure
        }
        return itemIDs.compactMap { id in
            guard let index = items.firstIndex(where: { $0.id == id }) else { return nil }
            let item = items[index]
            switch destination {
            case .own:
                items[index] = ClientItem(
                    id: item.id, title: item.title, status: item.status, priceCents: item.priceCents, ownership: .own,
                )
            case let .client(clientID):
                // An item that stays with its client keeps its code; one that changes hands loses it.
                var code = item.client?.id == clientID ? item.code : nil
                if code == nil, assignCodes {
                    code = takeNextCode(of: clientID)
                }
                items[index] = owned(item, by: clientID, code: code)
            }
            return items[index]
        }
    }

    func setCode(itemID: String, code: String?) async throws(APIFailure) -> String {
        codesSet.append((itemID, code))
        if let codeFailure {
            throw codeFailure
        }
        guard let index = items.firstIndex(where: { $0.id == itemID }), let client = items[index].client else {
            throw Self.failure(409, "invalid_state_transition", "This item is not a client's.")
        }
        let saved: String
        if let code {
            guard !items.contains(where: { $0.id != itemID && $0.code == code }) else {
                throw Self.failure(
                    409,
                    "already_exists",
                    "Another item already has the code \(code). Type a different one, or take the next code.",
                )
            }
            saved = code
            let number = Int(code.dropFirst(client.codeLetters.count)) ?? 0
            nextCodeNumbers[client.id] = max(nextCodeNumbers[client.id] ?? 1, number + 1)
        } else {
            saved = items[index].code ?? takeNextCode(of: client.id) ?? ""
        }
        items[index] = items[index].withCode(saved)
        return saved
    }

    // MARK: The server's rules

    private func checkSave(_ details: ClientDetails, except clientID: String?) throws(APIFailure) {
        if let saveFailure {
            throw saveFailure
        }
        if let holder = clients.first(where: { $0.id != clientID && $0.codeLetters == details.codeLetters }) {
            throw Self.failure(
                409,
                "already_exists",
                "Client \(holder.number) already has the letters \(holder.codeLetters). "
                    + "Add a letter to tell them apart.",
            )
        }
    }

    private func store(_ details: ClientDetails, as client: Client) -> Client {
        let saved = Client(
            id: client.id,
            number: client.number,
            name: details.name,
            codeLetters: details.codeLetters,
            colorName: details.color.rawValue,
            phone: details.phone,
            email: details.email,
            updateCadence: details.updateCadence,
            payout: details.payout,
            nextCode: client.nextCode,
        )
        clients.removeAll { $0.id == client.id }
        clients.append(saved)
        clients.sort { $0.number < $1.number }
        return current(saved)
    }

    private func takeNextCode(of clientID: String) -> String? {
        guard let client = clients.first(where: { $0.id == clientID }) else { return nil }
        let number = nextCodeNumbers[clientID] ?? 1
        nextCodeNumbers[clientID] = number + 1
        return ClientRules.formatCode(letters: client.codeLetters, number: number)
    }

    private func owned(_ item: ClientItem, by clientID: String, code: String?) -> ClientItem {
        ClientItem(
            id: item.id,
            title: item.title,
            status: item.status,
            priceCents: item.priceCents,
            ownership: .client,
            client: clients.first { $0.id == clientID }?.reference,
            code: code,
        )
    }
}

extension FakeClientsService {
    /// The server's order for a filter (`listItems`' `sort`): every client's items by the
    /// client's number and then by code, one client's by code, the ones without a code last;
    /// every order ends newest added first, which is the order the items are kept in.
    fileprivate static func sorted(_ items: [ClientItem], for filter: ClientItemsFilter) -> [ClientItem] {
        switch filter {
        case .own, .unsorted:
            items
        case .clients, .client:
            // As the server (`itemListOrder`): each client's items for sale first, then the sold.
            items.enumerated().sorted { left, right in
                let first = (
                    left.element.client?.number ?? .max,
                    left.element.isSold ? 1 : 0,
                    left.element.code == nil ? 1 : 0,
                )
                let second = (
                    right.element.client?.number ?? .max,
                    right.element.isSold ? 1 : 0,
                    right.element.code == nil ? 1 : 0,
                )
                if first != second {
                    return first < second
                }
                let codes = (left.element.codeNumber ?? 0, right.element.codeNumber ?? 0)
                return codes.0 == codes.1 ? left.offset < right.offset : codes.0 < codes.1
            }
            .map(\.element)
        }
    }
}

// MARK: ClientAgreementService

extension FakeClientsService {
    func agreement(clientID: String) async throws(APIFailure) -> [AgreementPage] {
        try await agreements.agreement(clientID: clientID)
    }

    func uploadAgreementPage(
        clientID: String,
        file: Data,
        idempotencyKey: String,
    ) async throws(APIFailure) -> AgreementPage {
        try await agreements.uploadAgreementPage(clientID: clientID, file: file, idempotencyKey: idempotencyKey)
    }

    func saveAgreement(clientID: String, pageIDs: [String]) async throws(APIFailure) -> [AgreementPage] {
        try await agreements.saveAgreement(clientID: clientID, pageIDs: pageIDs)
    }

    func removeAgreement(clientID: String) async throws(APIFailure) {
        try await agreements.removeAgreement(clientID: clientID)
    }

    func agreementFile(clientID: String, pageID: String) async throws(APIFailure) -> Data {
        try await agreements.agreementFile(clientID: clientID, pageID: pageID)
    }
}

/// The next code: as the server answers it, and as the seller sets it (`setClientNextCode`).
extension FakeClientsService {
    /// The client with their item count and next code as they are now.
    private func current(_ client: Client) -> Client {
        Client(
            id: client.id,
            number: client.number,
            name: client.name,
            codeLetters: client.codeLetters,
            colorName: client.colorName,
            phone: client.phone,
            email: client.email,
            updateCadence: client.updateCadence,
            payout: client.payout,
            itemCount: items.count { $0.client?.id == client.id },
            itemsNote: sendsItemsNote ? itemsNote(of: client) : nil,
            // As the server answers it: the code she set, unless an item has it or a later one.
            nextCode: max(
                nextCodeSet[client.id] ?? "",
                ClientRules.formatCode(letters: client.codeLetters, number: nextCodeNumbers[client.id] ?? 1),
            ),
            nextCodeSet: nextCodeSet[client.id],
        )
    }

    /// The client's two numbers in the server's words: what is still for sale (a draft, ready,
    /// or listed, and not given back), and what sold.
    private func itemsNote(of client: Client) -> String {
        let theirs = items.filter { $0.client?.id == client.id }
        let forSale = theirs.count { ["draft", "ready", "listed"].contains($0.status) && $0.returnedOn == nil }
        return "\(forSale) for sale, \(theirs.count { $0.isSold }) sold"
    }

    func setNextCode(clientID: String, to code: String?) async throws(APIFailure) -> Client {
        nextCodesSet.append((clientID, code))
        if let nextCodeFailure {
            throw nextCodeFailure
        }
        guard let client = clients.first(where: { $0.id == clientID }) else {
            throw Self.failure(404, "not_found", "Client was not found.")
        }
        nextCodeSet[clientID] = code
        return current(client)
    }
}

import APIClient
import Core
import Foundation
import ListoraAPI
import Observation

/// Editing an item that is already saved (the item screen's Edit): every detail the review
/// shows, its measurements, its list price, its cost, and where it was bought. Nothing is sent
/// until Save, and Cancel leaves the item as it was.
///
/// A change here is Listora's own. It never changes a listing on a shop, which keeps the title,
/// text, and price it has there (`replaceItem`); the screen says so while the item is for sale
/// somewhere (``shopNote``). A shop's price is changed on that shop's card (Change price).
@MainActor
@Observable
final class ItemEditModel: Identifiable {
    enum Phase: Equatable {
        case loading
        case editing
        case failed(message: String)
    }

    let itemID: String
    private(set) var phase: Phase = .loading
    private(set) var item: Item?
    private(set) var form: ReviewForm?
    /// The item's photos: their order and removing one, each saved at once (``ItemPhotosModel``).
    private(set) var photos: ItemPhotosModel?
    /// The detail whose in-place editor is open, with its text so far.
    var editing: ReviewFlowModel.FieldDraft?
    /// The list price and the cost as their fields hold them, in cents; nil is none.
    var listPriceCents: Int?
    var costCents: Int?
    /// The lowest price she would take ("Don't sell below"), in cents; nil is none. Price drops
    /// stop at it, and the server refuses one above the list price.
    var floorCents: Int?
    /// Where it was bought, as typed.
    var purchaseSource = ""
    /// The day it was bought; nil is none.
    var purchaseDate: Date?
    private(set) var isSaving = false
    /// Why the last Save did not go through, safe to show.
    private(set) var failure: String?
    /// The editor of the haul the item is part of, while it is open ("Edit haul").
    var editingHaul: HaulEditModel?
    /// A change to the item's haul reached the server while the sheet was open.
    private(set) var haulChanged = false

    private let service: any ReviewService
    private let photoService: any ItemPhotoEditing

    init(itemID: String, service: any ReviewService, photos photoService: any ItemPhotoEditing = NoItemPhotos()) {
        self.itemID = itemID
        self.service = service
        self.photoService = photoService
    }

    func load() async {
        phase = .loading
        do {
            try await fill(from: service.item(id: itemID))
            phase = .editing
        } catch {
            phase = .failed(message: error.message)
        }
    }

    // MARK: Editing

    func update(_ key: ReviewFieldKey, to value: FieldValue) {
        form?.set(key, to: value)
    }

    /// Opens `key`'s in-place editor, keeping the text of the one open before.
    func beginEditing(_ key: ReviewFieldKey) {
        commitEditing()
        guard let form else { return }
        editing = ReviewFlowModel.FieldDraft(key: key, text: form.field(key).value.editingText)
    }

    /// Keeps the open editor's text in the form and closes the editor; with `key`, only when the
    /// open editor is that detail's.
    func commitEditing(_ key: ReviewFieldKey? = nil) {
        guard let draft = editing, key == nil || key == draft.key else { return }
        editing = nil
        update(draft.key, to: FieldValue.parse(draft.text, as: draft.key.kind))
    }

    /// Sets a measurement, in the unit it already has (inches for a new one); nil removes it.
    func enterMeasurement(_ kind: MeasurementKind, _ value: Double?) {
        commitEditing()
        let unit = form?.details.measurement(named: kind.rawValue)?.unit ?? .inches
        form?.setMeasurement(
            named: kind.rawValue,
            to: value.map { ItemMeasurement(name: kind.rawValue, value: $0, unit: unit) },
        )
    }

    // MARK: The haul

    /// Opens the editor of the haul the item is part of; nothing for an item in none.
    func beginEditingHaul() {
        commitEditing()
        guard let haul = item?.haul else { return }
        editingHaul = HaulEditModel(haul: haul, service: service)
    }

    /// Closes the haul's editor. Once the haul was saved, the item is read again for its new
    /// share and version: what she has not touched here follows the haul, and what she changed
    /// here and has not saved stays as she left it.
    func finishEditingHaul(saved: Bool) async {
        editingHaul = nil
        guard saved else { return }
        haulChanged = true
        guard let before = item, let after = try? await service.item(id: itemID) else { return }
        if source == before.details.purchaseSource {
            purchaseSource = after.details.purchaseSource ?? ""
        }
        if boughtOn == before.details.purchaseDate {
            purchaseDate = after.details.purchaseDate.flatMap(ReviewFlowModel.date(fromDay:))
        }
        if costCents.map(Int64.init) == before.details.cost?.amountCents {
            costCents = after.details.cost.map { Int($0.amountCents) }
        }
        item = after
    }

    // MARK: What the screen says

    /// The cost is the item's share of a haul, which only the haul changes: the field is off.
    var isInHaul: Bool {
        item?.haul != nil
    }

    /// What a change does not do, while the item is for sale on a shop: nil when it is on none.
    var shopNote: String? {
        guard let item else { return nil }
        let shops = item.listings
            .filter { $0.status.value1 == .active }
            .map { Formatting.marketplaceName($0.marketplace.id) }
        guard !shops.isEmpty else { return nil }
        let names = ListFormatter.localizedString(byJoining: shops)
        return "This changes the item in Listora only. Its \(shops.count == 1 ? "listing" : "listings") on "
            + "\(names) \(shops.count == 1 ? "keeps" : "keep") the title, text, and price "
            + "\(shops.count == 1 ? "it has" : "they have") there. To change a shop's price, use Change price "
            + "on that shop's card."
    }

    /// Whether anything differs from the item as it was read.
    var hasChanges: Bool {
        guard let item, let form else { return false }
        if form.hasEdits || editing.map({ $0.text != form.field($0.key).value.editingText }) == true {
            return true
        }
        return listPriceCents.map(Int64.init) != item.details.listPrice?.amountCents
            || floorCents.map(Int64.init) != item.details.floorPrice?.amountCents
            || (!isInHaul && costCents.map(Int64.init) != item.details.cost?.amountCents)
            || source != item.details.purchaseSource
            || (!isInHaul && boughtOn != item.details.purchaseDate)
    }

    /// Why the prices cannot be saved as they are, said before the server would refuse them: a
    /// price to stop at that is above the list price.
    var floorProblem: String? {
        guard let floorCents, let listPriceCents, floorCents > listPriceCents else { return nil }
        return "Don't sell below can't be more than the list price. Lower it, or empty it for none."
    }

    /// Whether Save has something it can send.
    var canSave: Bool {
        hasChanges && floorProblem == nil && !isSaving
    }

    // MARK: Saving

    /// Saves what changed; true once the server has it. A change made elsewhere meanwhile (a
    /// version conflict) is read, and what she changed here is applied on top of it once.
    func save() async -> Bool {
        commitEditing()
        guard let item, canSave else { return false }
        isSaving = true
        failure = nil
        defer { isSaving = false }
        do {
            let saved = try await replace(item)
            fill(from: saved)
            return true
        } catch {
            failure = error.message
            return false
        }
    }

    private func replace(_ current: Item) async throws(APIFailure) -> Item {
        do {
            return try await service.replace(
                itemID: current.id,
                with: ItemReplace(expectedVersion: current.version, details: edited(current)),
            )
        } catch where error.knownCode == .versionConflict {
            let latest = try await service.item(id: itemID)
            return try await service.replace(
                itemID: latest.id,
                with: ItemReplace(expectedVersion: latest.version, details: edited(latest)),
            )
        }
    }

    /// `base`'s details with what she changed here applied: only the details she touched, so
    /// nothing else of the item is written over.
    private func edited(_ base: Item) -> ItemDetails {
        guard let item, let form else { return base.details }
        var details = form.applyingEdits(to: base.details)
        if listPriceCents.map(Int64.init) != item.details.listPrice?.amountCents {
            details.listPrice = listPriceCents.map { Money(amountCents: Int64($0), currency: .usd) }
        }
        if base.haul == nil, !isInHaul, costCents.map(Int64.init) != item.details.cost?.amountCents {
            details.cost = costCents.map { Money(amountCents: Int64($0), currency: .usd) }
        }
        if source != item.details.purchaseSource {
            details.purchaseSource = source
        }
        if floorCents.map(Int64.init) != item.details.floorPrice?.amountCents {
            details.floorPrice = floorCents.map { Money(amountCents: Int64($0), currency: .usd) }
        }
        if base.haul == nil, !isInHaul, boughtOn != item.details.purchaseDate {
            details.purchaseDate = boughtOn
        }
        return details
    }

    /// The day it was bought as it is saved (`2026-12-07`); nil for none.
    private var boughtOn: String? {
        purchaseDate.map(ReviewFlowModel.day)
    }

    /// Where it was bought as it is saved: trimmed, and nil when empty.
    private var source: String? {
        let trimmed = purchaseSource.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private func fill(from loaded: Item) {
        item = loaded
        // No "Check these" group: the item was reviewed, so its details keep their own places.
        form = ReviewForm(item: loaded, result: nil, attention: [])
        editing = nil
        listPriceCents = loaded.details.listPrice.map { Int($0.amountCents) }
        costCents = loaded.details.cost.map { Int($0.amountCents) }
        purchaseSource = loaded.details.purchaseSource ?? ""
        floorCents = loaded.details.floorPrice.map { Int($0.amountCents) }
        purchaseDate = loaded.details.purchaseDate.flatMap(ReviewFlowModel.date(fromDay:))
        // Made once: the photos keep the changes already made to them if the item is read again.
        if photos == nil {
            photos = ItemPhotosModel(itemID: loaded.id, photos: loaded.photos, service: photoService)
        }
    }
}

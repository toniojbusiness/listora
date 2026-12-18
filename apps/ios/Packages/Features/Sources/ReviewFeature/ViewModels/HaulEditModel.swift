import APIClient
import Core
import Foundation
import ListoraAPI
import Observation

/// Editing the haul a saved item is part of (Edit on the item, "Edit haul"): what the whole haul
/// cost, how many items it had, and the day and the place it was bought (docs/features/hauls.md).
/// It is the haul's own step on the server (`replaceHaul`), saved with its own Save: every item
/// in the haul then gets its new share as its cost, and takes the day and the place. Nothing is
/// sent until Save, Cancel leaves the haul as it was, and nothing changes on a shop.
@MainActor
@Observable
final class HaulEditModel: Identifiable {
    /// The haul as it was read.
    let haul: Haul
    /// What the whole haul cost, in cents; nil while the field is empty.
    var totalCents: Int?
    /// How many items the haul had, as typed.
    var countText: String
    /// The day it was bought; nil is none.
    var purchaseDate: Date?
    /// Where it was bought, as typed.
    var purchaseSource: String
    private(set) var isSaving = false
    /// Why the last Save did not go through, safe to show.
    private(set) var failure: String?

    private let service: any ReviewService

    init(haul: Haul, service: any ReviewService) {
        self.haul = haul
        self.service = service
        totalCents = Int(haul.total.amountCents)
        countText = String(haul.itemCount)
        purchaseDate = haul.purchaseDate.flatMap(ReviewFlowModel.date(fromDay:))
        purchaseSource = haul.purchaseSource ?? ""
    }

    /// The most items a haul holds, as the server has it.
    static let largestCount = 10000

    /// How many items the haul had; nil while the field holds no whole number.
    var count: Int? {
        Int(countText.trimmingCharacters(in: .whitespaces))
    }

    /// Whether anything differs from the haul as it was read.
    var hasChanges: Bool {
        totalCents.map(Int64.init) != haul.total.amountCents
            || count != Int(haul.itemCount)
            || boughtOn != haul.purchaseDate
            || source != haul.purchaseSource
    }

    /// Why the haul cannot be saved as the form holds it, said before the server would refuse
    /// it; nil when it can.
    var problem: String? {
        guard totalCents != nil else { return "Type what the whole haul cost." }
        guard let count, count >= 1 else { return "Type how many items the haul had." }
        let added = Int(haul.itemsAdded)
        if count < added {
            return "\(added) of this haul's items are in Listora, so it can't have fewer than \(added)."
        }
        if count > Self.largestCount {
            return "A haul can have 10,000 items at most."
        }
        return nil
    }

    /// What each item costs with the total and the count as the form holds them: "$1.67 each".
    var eachText: String? {
        guard let totalCents, let count, count >= 1 else { return nil }
        let each = HaulPresentation.eachCents(totalCents: Int64(totalCents), count: count)
        return "\(Formatting.money(cents: each)) each"
    }

    /// What Save does, under the fields.
    var consequence: String {
        let added = Int(haul.itemsAdded)
        let who = added == 1
            ? "The item of this haul that is in Listora gets its new share as its cost, and takes"
            : "All \(added) items of this haul that are in Listora get their new share as their cost, and take"
        return "\(who) the day and the place. Nothing changes on a shop."
    }

    /// Whether Save has something it can send.
    var canSave: Bool {
        hasChanges && problem == nil && !isSaving
    }

    /// Saves the haul as the form holds it: the haul as the server then has it, or nil with
    /// ``failure`` when it did not go through (and nil, with nothing sent, when nothing changed).
    func save() async -> Haul? {
        guard canSave, let totalCents, let count else { return nil }
        isSaving = true
        failure = nil
        defer { isSaving = false }
        do {
            return try await service.replaceHaul(
                haulID: haul.id,
                with: HaulReplace(
                    total: Money(amountCents: Int64(totalCents), currency: haul.total.currency),
                    itemCount: Int32(count),
                    purchaseDate: boughtOn,
                    purchaseSource: source,
                ),
            )
        } catch {
            failure = error.message
            return nil
        }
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
}

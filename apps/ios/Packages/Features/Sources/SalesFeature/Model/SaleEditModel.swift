import APIClient
import DesignSystem
import Foundation
import ListoraAPI
import Observation

/// Edit on a sale (docs/features/sales.md, "Correcting a sale"): what each item sold for, the
/// shipping the buyer paid, the day, the fees, the label cost, and, on a sale she marked sold
/// herself, where it sold. It opens with the sale as it is; Save sends only what she changed,
/// and only Listora's record changes. A sale on a paid statement comes back with the server's
/// sentence saying by how much the client's share would differ; the screen asks it with the
/// typed word, and the same Save then carries it.
@MainActor
@Observable
final class SaleEditModel: Identifiable {
    let sale: Sale
    /// What each item sold for, by item id, in cents; an item is missing while its field is empty.
    var prices: [String: Int]
    var shippingChargedCents: Int?
    /// The day it sold; the time of day stays the sale's own.
    var soldOn: Date
    /// The sale's fees as one amount; nil while the field is empty, which leaves them as they are.
    var feesCents: Int?
    var labelCostCents: Int?
    var marketplace: KnownMarketplace?
    private(set) var isSaving = false
    /// Why the last Save did not go through, safe to show.
    private(set) var failure: String?
    /// The server's question for a sale on a paid statement, until she answers it.
    var asking: RemovalConfirmation?

    private let service: any SaleCorrecting
    private let calendar: Calendar
    private let timeZone: String

    init(
        sale: Sale,
        service: any SaleCorrecting,
        calendar: Calendar = .current,
        timeZone: String = TimeZone.current.identifier,
    ) {
        self.sale = sale
        self.service = service
        self.calendar = calendar
        self.timeZone = timeZone
        prices = Dictionary(
            sale.items.map { ($0.itemId, Int($0.salePrice.amountCents)) },
            uniquingKeysWith: { first, _ in first },
        )
        shippingChargedCents = Int(sale.shippingCharged?.amountCents ?? 0)
        soldOn = sale.soldAt
        feesCents = Self.fees(of: sale)
        labelCostCents = sale.shippingCost.map { Int($0.amountCents) }
        marketplace = sale.marketplace.value1
    }

    /// Whether where it sold can be corrected: only on a sale she marked sold herself.
    var canChangeShop: Bool {
        sale.detectionSource.value1 == .manual
    }

    /// The shop's name, for the sentences about a sale Listora read from it.
    var shopName: String {
        SaleFormatting.marketplaceName(sale.marketplace.value2 ?? sale.marketplace.value1?.rawValue ?? "")
    }

    /// What Listora says about the fees as they are now.
    var feesHint: String {
        if sale.correctedFigures?.contains(where: { $0.value1 == .fees }) == true {
            return "As you corrected them. A later read of \(shopName) leaves them."
        }
        if sale.feesEstimated == true {
            return "Listora's estimate. Type what \(shopName) took to make it exact."
        }
        return sale.fees == nil ? "None recorded yet." : "As \(shopName) reported them."
    }

    /// What the buyer paid with the figures as typed: the prices plus the shipping.
    private var buyerPaidCents: Int {
        prices.values.reduce(0, +) + (shippingChargedCents ?? 0)
    }

    /// Why the figures cannot be saved as typed, said before the server would refuse them.
    var problem: String? {
        if sale.items.contains(where: { prices[$0.itemId] == nil }) {
            return "Type what each item sold for."
        }
        if let feesCents, feesCents > buyerPaidCents {
            return "The fees can't be more than what the buyer paid."
        }
        return nil
    }

    /// Only the figures she changed; nil when everything is as the sale has it.
    var figures: SaleFigures? {
        let money = { (cents: Int) in Money(amountCents: Int64(cents), currency: .usd) }
        let changedPrices = sale.items.compactMap { item -> Components.Schemas.SaleItemPrice? in
            guard let cents = prices[item.itemId], Int64(cents) != item.salePrice.amountCents else { return nil }
            return .init(itemId: item.itemId, salePrice: money(cents))
        }
        let shipping = shippingChargedCents ?? 0
        let day = correctedTime
        let fees = feesCents.flatMap { $0 == Self.fees(of: sale) ? nil : $0 }
        let label = labelCostCents.flatMap { Int64($0) == sale.shippingCost?.amountCents ? nil : $0 }
        let shop = marketplace.flatMap { canChangeShop && $0 != sale.marketplace.value1 ? $0 : nil }
        let figures = SaleFigures(
            soldAt: day,
            marketplace: shop,
            items: changedPrices.isEmpty ? nil : changedPrices,
            shippingCharged: Int64(shipping) == (sale.shippingCharged?.amountCents ?? 0) ? nil : money(shipping),
            fees: fees.map(money),
            shippingCost: label.map(money),
        )
        return figures == SaleFigures() ? nil : figures
    }

    var canSave: Bool {
        figures != nil && problem == nil && !isSaving
    }

    /// Saves what changed; the sale as the server has it now, or nil when it did not go through
    /// (``failure`` says why, or ``asking`` holds the server's question about a paid statement).
    func save() async -> Sale? {
        guard let figures, problem == nil, !isSaving else { return nil }
        isSaving = true
        failure = nil
        defer { isSaving = false }
        do {
            return try await service.correct(saleID: sale.id, figures, timeZone: timeZone)
        } catch {
            if error.code == "confirmation_required" {
                asking = SaleRemovals.correctingPaid(error.message)
            } else {
                failure = error.message
            }
            return nil
        }
    }

    /// The sale's time with the day she picked: the same time of day on that day; nil when the
    /// day is the sale's own.
    private var correctedTime: Date? {
        guard !calendar.isDate(soldOn, inSameDayAs: sale.soldAt) else { return nil }
        let time = calendar.dateComponents([.hour, .minute, .second], from: sale.soldAt)
        let moved = calendar.date(
            bySettingHour: time.hour ?? 12,
            minute: time.minute ?? 0,
            second: time.second ?? 0,
            of: soldOn,
        ) ?? soldOn
        // Never after now: the day she picked is today at the latest.
        return min(moved, Date())
    }

    /// The sale's fee lines as one amount, in cents; nil for a sale with none.
    private static func fees(of sale: Sale) -> Int? {
        sale.fees.map { lines in Int(lines.reduce(Int64(0)) { $0 + $1.amount.amountCents }) }
    }
}

extension SaleDetailModel {
    /// Whether Edit is offered: the sale stands, and it is read from the server, not a saved copy.
    var canEdit: Bool {
        guard let sale, savedCopy == nil else { return false }
        switch sale.status.value1 {
        case .detected, .confirmed, .shipped: return true
        case .canceled, .returned, nil: return false
        }
    }
}

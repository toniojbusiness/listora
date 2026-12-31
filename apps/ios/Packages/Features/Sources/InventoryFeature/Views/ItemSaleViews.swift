import APIClient
import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// A sale the item screen opens.
struct SaleLink: Identifiable, Hashable {
    let id: String
    /// The seller recorded this sale a moment ago ("Mark as sold"): its screen celebrates.
    var isNew = false
}

extension Item {
    /// Sold, whether or not the delists elsewhere are done: its tag wears the sold stamp.
    var isSold: Bool {
        switch status.value1 {
        case .soldPendingDelist, .sold, .shipped: true
        case .draft, .ready, .listed, .archived, nil: false
        }
    }

    /// Given back to its client: no longer stock, whatever its status (docs/features/pickups.md).
    var isReturned: Bool {
        returnedOn != nil
    }

    /// "Returned Dec 3" for an item given back, as its cards say; else its status in words.
    var standingLabel: String {
        guard !isSold, let returnedOn else { return status.label }
        return Formatting.returned(on: returnedOn)
    }

    /// Not sold or archived: a sale Listora did not see can be recorded. So can the sale of an
    /// item that reads Sold with no sale (``isSoldWithNoSale``).
    var canBeMarkedSold: Bool {
        switch status.value1 {
        case .draft, .ready, .listed: true
        case .soldPendingDelist, .sold, .shipped: saleSummary == nil
        case .archived, nil: false
        }
    }

    /// Sold, with no sale recorded: a listing she marked as sold on its shop by hand
    /// (docs/features/sales.md, "A sold item with no sale"). It counts for nothing until a sale
    /// says where it sold and for how much.
    var isSoldWithNoSale: Bool {
        isSold && saleSummary == nil
    }
}

/// After a cancel or return, the question whether to put the item back for sale; once sold, the
/// sale and the ending of its other listings; and, for a sold item that waits to ship, its place
/// in the pulling stage: "Ready to pack" once it is off the shelf for its order (so an item
/// opened by its sticker is marked from its own screen), then "Put it back".
struct ItemSaleBanners: View {
    let item: Item
    let environment: InventoryEnvironment
    /// The sold item's place in the pulling stage, once the item's screen read it.
    let pulling: ItemPulling?
    let model: ItemDetailModel
    @Binding var openSale: SaleLink?
    @Binding var markingSold: MarkSoldRequest?
    /// Opens the task a listing waits on, by its operation.
    let openTask: (String) -> Void

    var body: some View {
        if let prompt = item.relistPrompt, environment.saleScreens != nil {
            Banner(
                "The sale was \(prompt.saleStatus.value1 == .returned ? "returned" : "canceled"). "
                    + "Put it back for sale?",
                message: "Listora puts it back for sale only where you choose.",
                tone: .actionNeeded,
                action: .init("Choose", identifier: "item.relistPrompt.open") {
                    openSale = SaleLink(id: prompt.saleId)
                },
                identifier: "item.relistPrompt",
            )
        }
        if let summary = item.saleSummary {
            SoldSection(item: item, summary: summary, model: model) {
                if environment.saleScreens != nil {
                    openSale = SaleLink(id: summary.saleId)
                }
            }
            StillForSaleBanners(item: item, model: model, openTask: openTask)
        } else if item.isSoldWithNoSale, environment.saleScreens != nil {
            // Sold, and in none of her numbers: saying where it sold is what this screen is for.
            MarkSoldButton(item: item, request: $markingSold)
        }
        if item.isSold, let pulling, pulling.isShown() {
            // Nothing for an item that shipped, and while Pack check is off.
            pulling.row()
        }
    }
}

/// What a sold item's screen leads with (docs/features/today.md, "The sold item's page"): where its
/// order stands, what to pull and where it is kept, and the buttons that move it on or take a step
/// back; then where and for how much it sold, and the ending of its other listings.
struct SoldSection: View {
    let item: Item
    let summary: Components.Schemas.ItemSaleSummary
    let model: ItemDetailModel
    let open: () -> Void

    private var run: Components.Schemas.DelistRun? {
        item.delistRun
    }

    var body: some View {
        DetailSection(title: "Sold") {
            if let order = summary.fulfillment {
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xxs) {
                        StatusBadge(order.statusDisplay.label, tone: StatusTone(order.statusDisplay.tone))
                            .accessibilityIdentifier("item.fulfillment")
                        if let shipBy = summary.shipBy, order.stage.value1 != .completed {
                            Text(
                                "Ship by \(shipBy.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))",
                            )
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.textSecondary)
                        }
                    }
                    Label(findIt, systemImage: "archivebox")
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.textPrimary)
                        .accessibilityIdentifier("item.findIt")
                }
                if !order.steps.isEmpty {
                    StepButtons(
                        order.steps.map { step in
                            .init(
                                step,
                                title: step.title,
                                label: step.label(for: item.details.title ?? "this item"),
                                isUndo: step.isUndo,
                                identifier: "item.order.\(step.rawValue)",
                            )
                        },
                        running: model.takingStep,
                        isEnabled: model.busyMarketplace == nil,
                    ) { step in
                        Task { await model.take(step) }
                    }
                }
                Divider()
            }
            Button(action: open) {
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(soldOn)
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                        Spacer()
                        Text(Formatting.money(summary.salePrice))
                            .font(Typography.price)
                            .foregroundStyle(Palette.brand)
                    }
                    if let profit = summary.profit {
                        LabeledRow(
                            summary.feesEstimated == true ? "Profit (estimated)" : "Profit",
                            value: Formatting.money(profit),
                            note: summary.roiBasisPoints.map { "\(roi($0)) ROI" },
                        )
                    }
                    if let run {
                        StatusBadge(run.statusDisplay.label, tone: StatusTone(run.statusDisplay.tone))
                            .accessibilityIdentifier("item.delistRun")
                        DelistTiming(run: run)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("item.sale")
        }
    }

    /// "JR044 · Bin B-12", or its code alone while it is in no bin.
    private var findIt: String {
        let code = item.clientCode ?? item.sku
        return item.storageLocation.map { "\(code) · Bin \($0.code)" } ?? code
    }

    private var soldOn: String {
        let marketplace = summary.soldOn.map { Formatting.marketplaceName($0.id) } ?? "a shop"
        return "On \(marketplace), \(summary.soldAt.formatted(date: .abbreviated, time: .omitted))"
    }

    private func roi(_ basisPoints: Int64) -> String {
        let text = (Decimal(basisPoints) / 100).formatted(.number.precision(.fractionLength(0 ... 1)))
        return basisPoints > 0 ? "+\(text)%" : "\(text)%"
    }
}

/// A short warning for each listing still for sale after the item sold that Listora could not end,
/// with Retry or the task that has the steps. It holds up neither packing nor shipping.
private struct StillForSaleBanners: View {
    let item: Item
    let model: ItemDetailModel
    let openTask: (String) -> Void

    var body: some View {
        ForEach(results, id: \.operationId) { result in
            let shop = result.marketplace.value1?.rawValue ?? result.marketplace.value2 ?? ""
            Banner(
                "Still for sale on \(Formatting.marketplaceName(shop))",
                message: result.statusDisplay.detail ?? result.statusDisplay.label,
                tone: .actionNeeded,
                action: action(for: result, shop: shop),
                identifier: "item.issue.\(shop)",
            )
        }
    }

    private var results: [Components.Schemas.DelistResult] {
        (item.delistRun?.results ?? []).filter { result in
            switch result.state.value1 {
            case .failed, .needsUserAction, .canceled: true
            case .pending, .verifying, .delisted, .userConfirmed, nil: false
            }
        }
    }

    private func action(for result: Components.Schemas.DelistResult, shop: String) -> Banner.Action? {
        switch result.state.value1 {
        case .failed:
            .init("Retry", identifier: "item.issue.\(shop).retry") {
                Task { await model.retry(operationID: result.operationId, marketplace: shop) }
            }
        case .needsUserAction:
            .init("Open task", identifier: "item.issue.\(shop).task") { openTask(result.operationId) }
        default:
            nil
        }
    }
}

/// "Sold 23 s ago · 1 of 3 other listings ended", counting each second while the delists run,
/// then "Ended on all your other shops in 41 s".
private struct DelistTiming: View {
    let run: Components.Schemas.DelistRun

    var body: some View {
        let done = run.results.count { result in
            result.state.value1 == .delisted || result.state.value1 == .userConfirmed
        }
        let finished = run.completedAt != nil && done == run.results.count
        TimelineView(.periodic(from: .now, by: finished ? 3600 : 1)) { context in
            if let text = DelistClock.text(
                startedAt: run.startedAt,
                completedAt: run.completedAt,
                done: done,
                total: run.results.count,
                now: context.date,
            ) {
                Text(text)
                    .font(Typography.footnote.monospacedDigit())
                    .foregroundStyle(finished ? Palette.success : Palette.textSecondary)
                    .accessibilityIdentifier("item.delistRun.timing")
            }
        }
    }
}

import APIClient
import DesignSystem
import Foundation
import ListoraAPI

/// One sold order on Today, with only what packing it needs: its items, where each is kept, where
/// and when it sold and for how much, where it stands in the server's words, and its steps.
struct TodayOrderContent: Equatable, Identifiable {
    let saleID: String
    /// "Denim jacket · M"; "Denim jacket + 2 more" for a bundle.
    let title: String
    /// The order as a button's full name and a confirmation say it.
    let name: String
    /// Each item's code and bin; in a bundle also which item it is.
    let findIt: [String]
    /// "Depop · Sold Dec 12 · $45"
    let sold: String
    let status: TodayCardContent.Badge
    let shipBy: TodayCardContent.Fact?
    let thumbnailURL: URL?
    let steps: [OrderStep]

    var id: String {
        saleID
    }

    init(_ order: Components.Schemas.TodayOrder, now: Date, calendar: Calendar = .current) {
        saleID = order.saleId
        let names = order.items.map(Self.name(of:))
        let first = names.first ?? "This order"
        let isBundle = names.count > 1
        name = isBundle ? "\(first) + \(names.count - 1) more" : first
        let size = isBundle ? nil : order.items.first?.sizeLabel
        // The size stays with the last word, so a line never starts with it.
        title = size.map { "\(first)\u{a0}·\u{a0}\($0)" } ?? name
        findIt = order.items.map { item in
            let code = item.clientCode ?? item.sku
            let place = item.location.map { "\(code) · Bin \($0.code)" } ?? code
            guard isBundle else { return place }
            return ([place, Self.name(of: item)] + [item.sizeLabel].compactMap(\.self)).joined(separator: " · ")
        }
        let shop = TodayFormatting.marketplaceName(order.marketplace.value1?.rawValue ?? order.marketplace.value2 ?? "")
        let day = TodayCardContent.day(order.soldAt, calendar: calendar)
        sold = "\(shop) · Sold \(day) · \(TodayFormatting.money(order.salePrice))"
        let display = order.fulfillment.statusDisplay
        status = .init(label: display.label, tone: StatusTone(display.tone))
        shipBy = order.fulfillment.stage.value1 == .completed
            ? nil
            : order.shipBy.map { TodayCardContent.shipBy($0, now: now, calendar: calendar) }
        thumbnailURL = order.items.first?.thumbnailUrl.flatMap(URL.init(string:))
        steps = order.fulfillment.steps
    }

    private static func name(of item: Components.Schemas.TodayOrderItem) -> String {
        item.title ?? item.clientCode ?? "Untitled item"
    }
}

/// The sold orders by where they stand.
struct TodayOrdersContent: Equatable {
    var toPack: [TodayOrderContent] = []
    var toShip: [TodayOrderContent] = []
    var completed: [TodayOrderContent] = []

    init(_ orders: Components.Schemas.TodayOrders, now: Date, calendar: Calendar = .current) {
        let content = { TodayOrderContent($0, now: now, calendar: calendar) }
        toPack = orders.toPack.map(content)
        toShip = orders.toShip.map(content)
        completed = orders.completed.map(content)
    }

    /// The orders that still wait for the seller.
    var open: Int {
        toPack.count + toShip.count
    }
}

/// One listing still for sale after its item sold (docs/features/today.md, "Marketplace issues"):
/// the server's words, and the one thing that settles it.
struct TodayIssueContent: Equatable, Identifiable {
    enum Action: Equatable {
        case retry(operationID: String)
        case openTask(taskID: String)
        case openItem
    }

    let id: String
    let itemID: String
    let title: String
    let detail: String
    let status: TodayCardContent.Badge
    let thumbnailURL: URL?
    let action: Action

    init(_ issue: Components.Schemas.TodayIssue) {
        id = issue.id
        itemID = issue.item.id
        title = issue.item.title.map { "\($0): \(issue.title)" } ?? issue.title
        detail = issue.detail
        status = .init(label: issue.statusDisplay.label, tone: StatusTone(issue.statusDisplay.tone))
        thumbnailURL = issue.item.thumbnailUrl.flatMap(URL.init(string:))
        action = switch issue.action.value1 {
        case .retry: issue.operationId.map { .retry(operationID: $0) } ?? .openItem
        case .openTask: issue.taskId.map { .openTask(taskID: $0) } ?? .openItem
        case .openItem, nil: .openItem
        }
    }
}

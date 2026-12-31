import Foundation

/// The Today screen's answers: a card of every kind, or nothing to do.
extension StubAPIServer {
    static let shipCardID = "ship:7d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a"
    static let reconnectCardID = "reconnect:6c5b4a39-2817-4f6e-9d5c-4b3a29180716"
    static let draftsCardID = "review_drafts"

    /// A card of every kind and this week's sales, dated around now, in the server's words
    /// (`packages/today/src/cards.ts`).
    static func busyToday() -> String {
        func at(_ hours: Double) -> String {
            Date(timeIntervalSinceNow: hours * 3600).ISO8601Format()
        }
        let usd = { (cents: Int) in #"{"amountCents":\#(cents),"currency":"USD"}"# }
        let ship = #"{"id":"\#(shipCardID)","kind":"ship","urgency":"urgent","title":"Ship Lululemon Align pant","#
            + #""detail":"Sold on eBay","action":{"label":"Open sale","destination":"sale","itemId":"\#(itemId)","#
            + #""saleId":"1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"},"#
            + #""item":{"id":"\#(itemId)","sku":"AJ-000184","title":"Lululemon Align pant"},"#
            + #""shipment":{"saleId":"1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d","marketplace":"ebay","#
            + #""soldAt":"\#(at(-3))","shipBy":"\#(at(20))","location":{"code":"B-12","label":"Garage shelf 3"}}}"#
        let reconnect = #"{"id":"\#(reconnectCardID)","kind":"reconnect","urgency":"high","title":"Reconnect eBay","#
            + #""detail":"eBay stopped accepting Listora's access. Reconnect so Listora can keep your listings "#
            + #"there in sync.","action":{"label":"Reconnect","destination":"marketplaces","#
            + #""connectionId":"6c5b4a39-2817-4f6e-9d5c-4b3a29180716"},"connection":{"#
            + #""connectionId":"6c5b4a39-2817-4f6e-9d5c-4b3a29180716","marketplace":"ebay","#
            + #""displayName":"listora_seller","status":"reauth_required"}}"#
        let drafts = #"{"id":"\#(draftsCardID)","kind":"review_drafts","urgency":"normal","#
            + #""title":"2 drafts to review","#
            + #""detail":"Check their details and prices, and they're ready to list everywhere.","#
            + #""action":{"label":"Review drafts","destination":"drafts"},"#
            + #""drafts":{"count":2,"oldestCreatedAt":"\#(at(-50))"}}"#
        let money = #"{"thisWeek":{"start":"\#(at(-168))","end":"\#(at(0))","sales":3,"itemsSold":3,"#
            + #""salesTotal":\#(usd(14200)),"profit":\#(usd(6150)),"profitPendingSales":1},"#
            + #""lastWeek":{"start":"\#(at(-336))","end":"\#(at(-168))","sales":2,"itemsSold":2,"#
            + #""salesTotal":\#(usd(9800)),"profit":\#(usd(4100)),"profitPendingSales":0}}"#
        return #"{"generatedAt":"\#(at(0))","cards":[\#([ship, reconnect, drafts].joined(separator: ","))],"#
            + #""money":\#(money)}"#
    }

    static func caughtUpToday() -> String {
        let now = Date().ISO8601Format()
        let week = Date(timeIntervalSinceNow: -7 * 86400).ISO8601Format()
        let zero = #"{"start":"\#(week)","end":"\#(now)","sales":0,"itemsSold":0,"#
            + #""salesTotal":{"amountCents":0,"currency":"USD"},"profit":{"amountCents":0,"currency":"USD"},"#
            + #""profitPendingSales":0}"#
        return #"{"generatedAt":"\#(now)","cards":[],"money":{"thisWeek":\#(zero),"lastWeek":\#(zero)}}"#
    }

    /// What `GET /v1/today` answers.
    enum TodayState: Sendable {
        /// A card of every kind, and this week's sales.
        case busy
        /// Nothing to do and no sales.
        case caughtUp
        /// Thirty orders to pack, and a listing that could not be ended.
        case manyOrders
    }

    static func today(_ state: TodayState) -> String {
        switch state {
        case .busy: busyToday()
        case .caughtUp: caughtUpToday()
        case .manyOrders: manyOrdersToday()
        }
    }

    static func orderSaleID(_ index: Int) -> String {
        String(format: "01a2f000-0000-7000-8000-%012d", index)
    }

    static let issueOperationID = "01a2f000-0000-7000-8000-0000000000ff"

    /// A seller with thirty sold items to pack at once, and one listing still for sale elsewhere.
    static func manyOrdersToday() -> String {
        let now = Date.now
        let stamp = { (date: Date) in date.formatted(.iso8601) }
        let orders = (1 ... 30).map { index in
            """
            {"saleId":"\(orderSaleID(index))","marketplace":"\(index.isMultiple(of: 2) ? "depop" : "poshmark")",\
            "soldAt":"\(stamp(now.addingTimeInterval(-3600 * Double(index))))",\
            "shipBy":"\(stamp(now.addingTimeInterval(86400 * 3)))",\
            "salePrice":{"amountCents":\(2000 + index * 100),"currency":"USD"},\
            "items":[{"id":"\(orderSaleID(1000 + index))","sku":"AJ-\(String(format: "%06d", index))",\
            "clientCode":"JR\(String(format: "%03d", index))","title":"Vintage denim jacket \(index)",\
            "sizeLabel":"M","location":{"code":"B-\(index)"}}],\
            "fulfillment":{"stage":"to_pack","statusDisplay":{"tone":"neutral","label":"To pack"},\
            "canPack":true,"canShip":true,"canUndoPack":false,"canUndoShip":false}}
            """
        }
        let week = """
        {"start":"\(stamp(now.addingTimeInterval(-604_800)))","end":"\(stamp(now))","sales":0,"itemsSold":0,\
        "salesTotal":{"amountCents":0,"currency":"USD"},"profitPendingSales":0}
        """
        return """
        {"generatedAt":"\(stamp(now))","cards":[],"money":{"thisWeek":\(week),"lastWeek":\(week)},\
        "orders":{"toPack":[\(orders.joined(separator: ","))],"toShip":[],"completed":[]},\
        "issues":[{"id":"issue:\(issueOperationID)","item":{"id":"\(orderSaleID(1001))","sku":"AJ-000001",\
        "title":"Wool coat"},"soldOn":"depop","listingId":"\(orderSaleID(2001))","marketplace":"poshmark",\
        "title":"Still for sale on Poshmark",\
        "detail":"It sold on Depop, but Listora couldn't end its Poshmark listing. Poshmark didn't answer.",\
        "statusDisplay":{"tone":"failed","label":"Couldn't end the listing. Tap Retry."},\
        "action":"retry","operationId":"\(issueOperationID)"}]}
        """
    }
}

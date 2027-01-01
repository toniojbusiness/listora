import APIClient
import Foundation
import ListoraAPI
@testable import PackCheckFeature

/// A fake server with two invented sold items on the shelf: the tee (JR014, bin B-12) and the
/// dress (in no bin), and a scarf that has not sold. A code is read as the server reads it: the
/// sticker's own, or the code however it is typed. Every answer is in the words the server
/// sends; the app shows them as given.
actor FakePulls: PullService {
    struct PullCall: Equatable {
        let code: String
        let key: String
    }

    private(set) var pulled: Set<String> = []
    /// The pulled items in the order they were pulled.
    private var pulledInOrder: [String] = []
    private(set) var pullCalls: [PullCall] = []
    private(set) var putBackCalls: [String] = []
    private(set) var checks: [String] = []
    private var answered: [String: PullScan] = [:]
    private var failsNextPull = false
    private var failsNextList = false
    private var failsNextPutBack = false
    var enabled = true

    func setEnabled(_ value: Bool) {
        enabled = value
    }

    func failNextPull() {
        failsNextPull = true
    }

    func failNextList() {
        failsNextList = true
    }

    func failNextPutBack() {
        failsNextPutBack = true
    }

    private static func item(named name: String) -> [String: Any] {
        items()[name] ?? [:]
    }

    private static func items() -> [String: [String: Any]] {
        [
            "tee": [
                "itemId": "item-tee", "sku": "AJ-000184", "clientCode": "JR014",
                "description": "black Shaka Wear tee, 2XL", "title": "Shaka Wear tee",
                "location": ["code": "B-12", "label": "Garage shelf 3"],
            ],
            "dress": [
                "itemId": "item-dress", "sku": "AJ-000185",
                "description": "Free People dress", "title": "Free People dress",
            ],
            "scarf": ["itemId": "item-scarf", "sku": "AJ-000186", "clientCode": "JR020", "description": "Wool scarf"],
        ]
    }

    /// Which item a scanned or typed code names.
    private static func item(of code: String) -> String? {
        switch code.uppercased().replacingOccurrences(of: " ", with: "").replacingOccurrences(of: "-", with: "") {
        case "LISTORA:AJ000184", "JR014", "JR14": "tee"
        case "LISTORA:AJ000185": "dress"
        case "LISTORA:AJ000186", "JR020", "JR20": "scarf"
        default: nil
        }
    }

    private func order(_ name: String) -> [String: Any] {
        var item = Self.item(named: name)
        let isPulled = pulled.contains(name)
        if isPulled {
            item["pulledAt"] = "2026-12-16T20:00:00Z"
        }
        var order: [String: Any] = [
            "saleId": "sale-\(name)", "marketplace": "depop", "soldAt": "2026-12-16T02:30:00Z",
            "description": "the \(item["description"] ?? "")", "items": [item],
            "labelStatus": ["tone": "neutral", "label": "USPS •••• 8490 (from Depop)"],
            "packStatus": isPulled
                ? ["tone": "success", "label": "Ready to pack"]
                : ["tone": "neutral", "label": "Not packed"],
        ]
        if isPulled {
            order["pulls"] = ["pulled": 1, "total": 1, "ready": true, "label": "Ready to pack"]
        }
        return order
    }

    private func scan(
        _ verdict: String, tone: String, headline: String, detail: String? = nil,
        item: String? = nil, withOrder: Bool = false, canPull: Bool = false, canPutBack: Bool = false,
    ) throws(APIFailure) -> PullScan {
        var object: [String: Any] = [
            "verdict": verdict, "tone": tone, "headline": headline, "canPull": canPull, "canPutBack": canPutBack,
        ]
        if let detail {
            object["detail"] = detail
        }
        if let item {
            let itemObject = order(item)["items"].flatMap { ($0 as? [[String: Any]])?.first }
            object["item"] = itemObject
            if withOrder {
                object["order"] = order(item)
            }
        }
        do { return try decode(PullScan.self, object) } catch { throw APIFailure(error) }
    }

    func list() async throws(APIFailure) -> PullList {
        if failsNextList {
            failsNextList = false
            throw .networkUnavailable
        }
        guard enabled else {
            return try read(PullList.self, [
                "enabled": false, "bins": [], "toPull": 0, "pulled": 0, "readyOrders": 0,
                "summary": "Pack check is off. Turn it on in Settings, under Pack check, to pull your sold items.",
                "pulledItems": [[String: Any]](), "pulledSummary": "Nothing is pulled yet.",
                "generatedAt": "2026-12-16T20:00:00Z",
            ])
        }
        func entry(_ name: String) -> [String: Any] {
            var item = Self.item(named: name)
            if pulled.contains(name) {
                item["pulledAt"] = "2026-12-16T20:00:00Z"
            }
            return [
                "item": item, "saleId": "sale-\(name)", "marketplace": "depop",
                "soldAt": "2026-12-16T02:30:00Z", "sold": "Sold on Depop on Dec 15", "orderItems": 1,
                "orderPulled": pulled.contains(name) ? 1 : 0,
            ]
        }
        var bins: [[String: Any]] = []
        if !pulled.contains("tee") {
            bins.append(["code": "B-12", "label": "Garage shelf 3", "title": "Bin B-12", "items": [entry("tee")]])
        }
        if !pulled.contains("dress") {
            bins.append(["title": "Not in a bin", "items": [entry("dress")]])
        }
        let left = 2 - pulled.count
        return try read(PullList.self, [
            "enabled": true, "bins": bins, "toPull": left, "pulled": pulled.count, "readyOrders": pulled.count,
            "summary": left == 0
                ? "Everything is pulled. 2 orders are ready to pack."
                : "\(left) \(left == 1 ? "item" : "items") to pull.",
            // The one pulled last first, as the server sends them.
            "pulledItems": pulledInOrder.reversed().map(entry),
            "pulledSummary": pulledInOrder.isEmpty
                ? "Nothing is pulled yet."
                : "\(pulledInOrder.count) off the shelf. Put one back if it should stay on the shelf.",
            "generatedAt": "2026-12-16T20:00:00Z",
        ])
    }

    func pull(code: String, idempotencyKey: String) async throws(APIFailure) -> PullScan {
        pullCalls.append(PullCall(code: code, key: idempotencyKey))
        if failsNextPull {
            failsNextPull = false
            throw .networkUnavailable
        }
        // The same key is the same scan: its first answer again.
        if let before = answered[idempotencyKey] {
            return before
        }
        let answer = try verdict(of: code, pulling: true)
        answered[idempotencyKey] = answer
        return answer
    }

    func check(code: String) async throws(APIFailure) -> PullScan {
        checks.append(code)
        return try verdict(of: code, pulling: false)
    }

    private func verdict(of code: String, pulling: Bool) throws(APIFailure) -> PullScan {
        guard enabled else {
            return try scan(
                "off", tone: "action_needed", headline: "Pack check is off.",
                detail: "Turn it on in Settings, under Pack check, to pull your sold items.",
            )
        }
        guard let name = Self.item(of: code) else {
            return try scan("unknown_code", tone: "action_needed", headline: "That is not a Listora sticker.")
        }
        if name == "scarf" {
            return try scan(
                "not_sold", tone: "failed", headline: "This one has not sold. Leave it on the shelf.", item: name,
            )
        }
        if pulled.contains(name) {
            return try scan(
                "already_pulled", tone: "neutral", headline: "This one was already pulled just now.",
                detail: "Its order is ready to pack. Nothing changed.", item: name, withOrder: true, canPutBack: true,
            )
        }
        guard pulling else {
            return try scan(
                "to_pull", tone: "action_needed", headline: "Sold on Depop on Dec 15. It needs to ship.",
                detail: "Pull it from the shelf to get its order ready to pack.", item: name, withOrder: true,
                canPull: true,
            )
        }
        pulled.insert(name)
        pulledInOrder.append(name)
        return try scan(
            "pulled", tone: "success", headline: "Sold on Depop on Dec 15. Ready to pack.",
            detail: "Packing it needs only its shipping label.", item: name, withOrder: true, canPutBack: true,
        )
    }

    func putBack(saleID: String, itemID: String) async throws(APIFailure) -> PullScan {
        if failsNextPutBack {
            failsNextPutBack = false
            throw APIFailure(
                statusCode: 409, code: "invalid_state_transition",
                message: "This order is already packed. Unpack it first, then put the item back.", retryable: false,
            )
        }
        putBackCalls.append("\(saleID)/\(itemID)")
        let name = String(itemID.dropFirst("item-".count))
        pulled.remove(name)
        pulledInOrder.removeAll { $0 == name }
        return try scan(
            "put_back", tone: "neutral", headline: "Put back. It is to pull again.", item: name, withOrder: true,
        )
    }

    private func read<T: Decodable>(_ type: T.Type, _ object: [String: Any]) throws(APIFailure) -> T {
        do { return try decode(type, object) } catch { throw APIFailure(error) }
    }
}

/// What a model played for each answer, in order.
@MainActor
final class PlayedFeedback {
    private(set) var tones: [PullTone] = []

    func play(_ scan: PullScan) {
        tones.append(PullTone(scan.tone))
    }
}

/// A clock a test moves.
@MainActor
final class TestClock {
    var now = Date(timeIntervalSince1970: 1_797_000_000)
}

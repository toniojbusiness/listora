import APIClient
import Core
import Foundation
import ListoraAPI
import UIKit
@testable import PackCheckFeature

/// The scanned labels of the shared fixtures (packages/pack-check/src/test-fixtures.ts): order A's
/// label printed twice, read two ways, and order B's.
enum DoublePrint {
    static let labelA = "]C142094107\u{1d}9400111899223197428490"
    static let labelACopy = "420941079400111899223197428490"
    static let labelB = "420900129400111899223197420001"
}

/// Decodes a contract type from the JSON object the server would send.
func decode<T: Decodable>(_: T.Type, _ object: [String: Any]) throws -> T {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    return try decoder.decode(T.self, from: JSONSerialization.data(withJSONObject: object))
}

func order(_ saleID: String, title: String, packed: Bool = false) throws -> PackOrder {
    var object: [String: Any] = [
        "saleId": saleID,
        "marketplace": "depop",
        "soldAt": "2026-10-27T12:00:00Z",
        "description": "the \(title)",
        "buyerFirstName": "Sarah",
        "items": [["itemId": "item-\(saleID)", "sku": "AJ-000184", "description": title, "title": title]],
        "labelStatus": ["tone": "neutral", "label": "USPS •••• 8490 (from Depop)"],
        "packStatus": [
            "tone": packed ? "success" : "neutral",
            "label": packed ? "Packed just now (label matched)" : "Not packed",
        ],
    ]
    if packed {
        object["pack"] = [
            "packedAt": "2026-10-27T12:30:00Z", "trackingNumber": "9400111899223197428490",
            "matchedBy": "label", "labelMismatch": false,
        ]
    }
    return try decode(PackOrder.self, object)
}

func scan(_ verdict: String, tone: String, headline: String, canPack: Bool = false, canPhotoCheck: Bool = false) throws
    -> PackScan
{
    try decode(PackScan.self, [
        "verdict": verdict, "tone": tone, "headline": headline, "detail": "Detail.",
        "canPack": canPack, "canPhotoCheck": canPhotoCheck,
    ])
}

/// A fake server: orders A and B, each label packed once, as the server's rules say.
actor FakePackService: PackCheckService {
    var enabled = false
    var packedLabels: [String: String] = [:]
    struct PackCall: Equatable {
        let saleID: String
        let label: String
        let sticker: String?
        let photoCheck: Bool
        let key: String
    }

    var packCalls: [PackCall] = []
    var refreshes = 0
    var failSave = false
    var photos: [String] = []

    func setFailSave(_ value: Bool) {
        failSave = value
    }

    func isEnabled() async throws(APIFailure) -> Bool {
        enabled
    }

    func setEnabled(_ value: Bool) async throws(APIFailure) -> Bool {
        if failSave {
            throw .networkUnavailable
        }
        enabled = value
        return value
    }

    func orders() async throws(APIFailure) -> [PackOrder] {
        do {
            return try [
                order("sale-a", title: "black Shaka Wear tee, 2XL"),
                order("sale-b", title: "Free People dress"),
            ]
        } catch {
            throw APIFailure(error)
        }
    }

    func refreshLabels() async throws(APIFailure) -> Int {
        refreshes += 1
        return 1
    }

    /// Order A's label is A's; B's is B's; a label packed once is "already used".
    func check(label: String?, sticker _: String?, saleID: String?) async throws(APIFailure) -> PackScan {
        let tracking = label.map { $0.hasSuffix("8490") ? "A" : "B" }
        do {
            if let tracking, let packedOn = packedLabels[tracking], packedOn != saleID {
                return try scan("already_packed", tone: "failed", headline: "This label was already used.")
            }
            let own = (tracking == "A" && saleID == "sale-a") || (tracking == "B" && saleID == "sale-b")
            return own
                ? try scan("match", tone: "success", headline: "This label is for this order.", canPack: true)
                : try scan("wrong_order", tone: "failed", headline: "This label is for another order.")
        } catch {
            throw APIFailure(error)
        }
    }

    private(set) var handPacks: [String] = []

    func packWithoutScanning(saleID: String, idempotencyKey _: String) async throws(APIFailure) -> PackOrder? {
        handPacks.append(saleID)
        do {
            return try order(saleID, title: "tee", packed: true)
        } catch {
            throw APIFailure(error)
        }
    }

    func pack(
        saleID: String,
        label: String,
        sticker: String?,
        photoCheck: Bool,
        idempotencyKey: String,
    ) async throws(APIFailure) -> PackOrder {
        packCalls.append(PackCall(
            saleID: saleID,
            label: label,
            sticker: sticker,
            photoCheck: photoCheck,
            key: idempotencyKey,
        ))
        packedLabels[label.hasSuffix("8490") ? "A" : "B"] = saleID
        do {
            return try order(
                saleID,
                title: saleID == "sale-a" ? "black Shaka Wear tee, 2XL" : "Free People dress",
                packed: true,
            )
        } catch {
            throw APIFailure(error)
        }
    }

    func unpack(saleID: String) async throws(APIFailure) -> PackOrder {
        packedLabels = packedLabels.filter { $0.value != saleID }
        do { return try order(saleID, title: "unpacked") } catch { throw APIFailure(error) }
    }

    func addPhoto(saleID: String, jpeg _: Data, keys _: PackPhotoKeys) async throws(APIFailure) -> PackOrder {
        photos.append(saleID)
        do { return try order(saleID, title: "with photo", packed: true) } catch { throw APIFailure(error) }
    }

    func removePhoto(saleID: String) async throws(APIFailure) -> PackOrder {
        do { return try order(saleID, title: "without photo", packed: true) } catch { throw APIFailure(error) }
    }

    /// The label prints recorded, by idempotency key: a retry with the same key counts once.
    var labelPrints: [String: String] = [:]
    var failRecord = false

    func setFailRecord(_ value: Bool) {
        failRecord = value
    }

    func recordLabelPrint(
        saleID: String,
        trackingNumber: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> PackOrder {
        if failRecord {
            throw .networkUnavailable
        }
        labelPrints[idempotencyKey] = trackingNumber
        do {
            return try labeledOrder(saleID, printed: "Label printed just now")
        } catch {
            throw APIFailure(error)
        }
    }
}

/// An order whose label's file Listora can print, printed before when `printed` says so.
func labeledOrder(_ saleID: String, printed: String? = nil, file: Bool = true) throws -> PackOrder {
    var label: [String: Any] = [
        "trackingNumber": "9400111899223197428490", "carrier": "usps", "source": "marketplace",
    ]
    if file {
        label["fileUrl"] = "https://webapi.depop.com/presentation/api/v1/receipts/412/label/"
    }
    if let printed {
        label["printed"] = ["printedAt": "2026-10-27T12:30:00Z", "count": 1, "label": printed]
    }
    return try decode(PackOrder.self, [
        "saleId": saleID,
        "marketplace": "depop",
        "soldAt": "2026-10-27T12:00:00Z",
        "description": "the black Shaka Wear tee, 2XL",
        "items": [
            [
                "itemId": "item-1",
                "sku": "AJ-000184",
                "description": "black tee",
                "title": "Shaka Wear tee",
                "location": ["code": "B-12"],
            ],
            ["itemId": "item-2", "sku": "AJ-000185", "description": "green dress"],
        ],
        "label": label,
        "labelStatus": ["tone": "neutral", "label": "USPS •••• 8490 (from Depop)"],
        "labelPageUrl": "https://www.depop.com/sellinghub/sold-items/",
        "packStatus": ["tone": "neutral", "label": "Not packed"],
    ])
}

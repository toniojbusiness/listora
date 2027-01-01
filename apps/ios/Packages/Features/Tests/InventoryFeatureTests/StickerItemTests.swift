import APIClient
import Core
import Foundation
import Testing
@testable import InventoryFeature

/// Scan a sticker (docs/features/pack-check.md): the item a sticker's system code names.
@MainActor
struct StickerItemTests {
    let service = FakeInventoryService()

    private var environment: InventoryEnvironment {
        let copy = ListingCopyStore(directory: URL.temporaryDirectory.appending(path: "Sticker-\(UUID().uuidString)"))
        return InventoryEnvironment(service: service, listingCopy: copy)
    }

    @Test
    func `a system code finds its item, by one read that changes nothing`() async throws {
        let id = try await environment.itemID(forSKU: "AJ-000184")
        #expect(id == Fixtures.itemID)
        #expect(service.calls == ["itemBySKU:AJ-000184"])
        #expect(service.deleted.isEmpty)
    }

    @Test
    func `a code no item has is no item, and any other failure is told`() async throws {
        let none = try await environment.itemID(forSKU: "AJ-000999")
        #expect(none == nil)
        service.failure = .networkUnavailable
        await #expect(throws: APIFailure.networkUnavailable) {
            _ = try await environment.itemID(forSKU: "AJ-000184")
        }
    }
}

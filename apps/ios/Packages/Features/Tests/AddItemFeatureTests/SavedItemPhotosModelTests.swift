import APIClient
import Foundation
import Testing
@testable import AddItemFeature

/// A scripted ``SavedItemPhotoAdding``: it records each photo sent, with its keys, and fails
/// the next one with the failure queued for it.
private final class FakePhotoAdder: SavedItemPhotoAdding, @unchecked Sendable {
    struct Sent: Equatable {
        let sha256: String
        let role: PhotoRole
        let itemID: String
        let keys: SavedItemPhotoKeys
    }

    private let lock = NSLock()
    private var _sent: [Sent] = []
    private var _failures: [APIFailure] = []

    var sent: [Sent] {
        lock.withLock { _sent }
    }

    func fail(with failure: APIFailure) {
        lock.withLock { _failures.append(failure) }
    }

    func add(_ photo: PreparedPhoto, role: PhotoRole, toItem itemID: String, keys: SavedItemPhotoKeys)
        async throws(APIFailure)
    {
        let failure = lock.withLock { () -> APIFailure? in
            _sent.append(Sent(sha256: photo.sha256, role: role, itemID: itemID, keys: keys))
            return _failures.isEmpty ? nil : _failures.removeFirst()
        }
        if let failure {
            throw failure
        }
    }
}

/// Photos added to an item that is already saved: each is added once, in order, after the
/// photos the item has; one that did not go through is tried again with the same keys.
@MainActor
struct SavedItemPhotosModelTests {
    private let adder = FakePhotoAdder()

    private func model(room: Int = 22) -> SavedItemPhotosModel {
        SavedItemPhotosModel(itemID: "item-1", room: room, adder: adder)
    }

    private func shot(_ name: String) -> PreparedPhoto {
        PreparedPhoto(data: Data(name.utf8), width: 1600, height: 1200, sha256: name, sharpness: 100)
    }

    @Test
    func `nothing is sent until she chooses a photo`() {
        let model = model()
        #expect(model.entries.isEmpty)
        #expect(model.addedCount == 0)
        #expect(model.roomLeft == 22)
        #expect(adder.sent.isEmpty)
    }

    @Test
    func `camera photos are added in order, each once, with the role it was taken as`() async {
        let model = model()
        await model.add([(shot("a"), .flaw), (shot("b"), .detail)])
        #expect(adder.sent.map(\.sha256) == ["a", "b"])
        #expect(adder.sent.map(\.role) == [.flaw, .detail])
        #expect(adder.sent.map(\.itemID) == ["item-1", "item-1"])
        // Each photo has keys of its own.
        #expect(Set(adder.sent.map(\.keys.session)).count == 2)
        #expect(model.entries.map(\.state) == [.added, .added])
        #expect(model.addedCount == 2)
        #expect(model.roomLeft == 20)
        #expect(!model.isAdding)
    }

    @Test
    func `library photos are prepared as the Add screen prepares them, and one that is no photo is said`() async {
        let model = model()
        let photo = TestImages.jpeg(width: 3000, height: 2000)
        await model.add(library: [photo, Data("not a photo".utf8)])
        #expect(model.unreadable == 1)
        #expect(model.entries.count == 1)
        #expect(model.entries.first?.role == .detail)
        // Prepared: no wider than the Add screen sends, and added once.
        #expect(model.entries.first.map { max($0.photo.width, $0.photo.height) } == 2048)
        #expect(adder.sent.count == 1)
        #expect(model.addedCount == 1)
    }

    @Test
    func `a photo that did not go through says why, the rest still go, and Try again uses the same keys`() async {
        let model = model()
        adder.fail(with: .networkUnavailable)
        await model.add([(shot("a"), .detail), (shot("b"), .detail)])
        #expect(model.entries.map(\.state) == [.failed(APIFailure.networkUnavailable.message), .added])
        #expect(model.hasFailures)
        #expect(model.addedCount == 1)

        await model.retry()
        #expect(model.entries.map(\.state) == [.added, .added])
        #expect(!model.hasFailures)
        // The photo was sent again under the keys it had: the server adds it once.
        let first = adder.sent.filter { $0.sha256 == "a" }
        #expect(first.count == 2)
        #expect(first[0].keys == first[1].keys)
        // The one that went through was not sent again.
        #expect(adder.sent.count(where: { $0.sha256 == "b" }) == 1)
    }

    @Test
    func `photos beyond the item's room are left out`() async {
        let model = model(room: 1)
        await model.add([(shot("a"), .detail), (shot("b"), .detail)])
        #expect(adder.sent.map(\.sha256) == ["a"])
        #expect(model.roomLeft == 0)
        await model.add([(shot("c"), .detail)])
        #expect(adder.sent.count == 1)
    }
}

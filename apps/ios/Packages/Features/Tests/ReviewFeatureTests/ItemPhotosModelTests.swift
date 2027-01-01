import APIClient
import Foundation
import ListoraAPI
import Testing
@testable import ReviewFeature

/// A scripted ``ItemPhotoEditing``: it keeps the photos as a server would, records each call,
/// and fails the next call with the failure queued for it.
private final class FakeItemPhotos: ItemPhotoEditing, @unchecked Sendable {
    enum Call: Equatable {
        case photos
        case reorder([String])
        case remove(String)
    }

    private let lock = NSLock()
    private var _photos: [Schemas.Photo]
    private var _calls: [Call] = []
    private var _failures: [APIFailure] = []

    init(photos: [Schemas.Photo]) {
        _photos = photos
    }

    var calls: [Call] {
        lock.withLock { _calls }
    }

    func fail(with failure: APIFailure) {
        lock.withLock { _failures.append(failure) }
    }

    /// What the server has from now on: photos added elsewhere, or made ready.
    func set(_ photos: [Schemas.Photo]) {
        lock.withLock { _photos = photos }
    }

    /// Each read answers the next of `reads`, then the last one again.
    private var _reads: [[Schemas.Photo]] = []

    func answerReads(with reads: [[Schemas.Photo]]) {
        lock.withLock { _reads = reads }
    }

    func photos(itemID _: String) async throws(APIFailure) -> [Schemas.Photo] {
        lock.withLock {
            _calls.append(.photos)
            if _reads.count > 1 {
                _photos = _reads.removeFirst()
            } else if let last = _reads.first {
                _photos = last
            }
            return _photos
        }
    }

    func reorder(itemID _: String, photoIDs: [String]) async throws(APIFailure) -> [Schemas.Photo] {
        let answer = lock.withLock { () -> Result<[Schemas.Photo], APIFailure> in
            _calls.append(.reorder(photoIDs))
            if !_failures.isEmpty {
                return .failure(_failures.removeFirst())
            }
            _photos = photoIDs.enumerated().compactMap { position, id in
                var photo = _photos.first { $0.id == id }
                photo?.position = Int32(position)
                return photo
            }
            return .success(_photos)
        }
        return try answer.get()
    }

    func remove(itemID _: String, photoID: String) async throws(APIFailure) {
        let failure = lock.withLock { () -> APIFailure? in
            _calls.append(.remove(photoID))
            if !_failures.isEmpty {
                return _failures.removeFirst()
            }
            _photos.removeAll { $0.id == photoID }
            return nil
        }
        if let failure {
            throw failure
        }
    }
}

/// The photos of a saved item in Edit: the cover, the order, and removing one, each made at once
/// and none of them touching anything else of the item.
@MainActor
struct ItemPhotosModelTests {
    private let photos = (0 ..< 3).map { Fixtures.photo($0, status: .ready) }

    private func model(_ service: FakeItemPhotos) -> ItemPhotosModel {
        ItemPhotosModel(itemID: Fixtures.itemID, photos: photos, service: service)
    }

    private func ids(_ model: ItemPhotosModel) -> [String] {
        model.photos.map(\.id)
    }

    @Test
    func `it opens with the item's photos in their order, and nothing is sent`() {
        let service = FakeItemPhotos(photos: photos)
        let model = model(service)
        #expect(ids(model) == photos.map(\.id))
        #expect(!model.changed)
        #expect(service.calls.isEmpty)
    }

    @Test
    func `edit opens with the saved item's photos, changes none of them, and sends nothing`() async {
        let reviews = FakeReviewService()
        var item = Fixtures.appliedItem(version: 7)
        item.status = .init(value1: .ready, value2: "ready")
        item.photos = photos
        await reviews.setItems([.success(item)])
        let service = FakeItemPhotos(photos: photos)
        let edit = ItemEditModel(itemID: item.id, service: reviews, photos: service)
        await edit.load()
        #expect(edit.photos?.photos.map(\.id) == photos.map(\.id))
        #expect(edit.photos?.changed == false)
        #expect(!edit.hasChanges)
        #expect(service.calls.isEmpty)
        #expect(await reviews.replacements.isEmpty)
    }

    @Test
    func `making a photo the cover moves it to the front and keeps the others' order`() async {
        let service = FakeItemPhotos(photos: photos)
        let model = model(service)
        await model.makeCover(photos[2].id)
        let order = [photos[2].id, photos[0].id, photos[1].id]
        #expect(service.calls == [.reorder(order)])
        #expect(ids(model) == order)
        #expect(model.changed)
        // The cover is already the cover: nothing is sent.
        await model.makeCover(photos[2].id)
        #expect(service.calls.count == 1)
    }

    @Test
    func `a photo moves one place earlier or later, and never past an end`() async {
        let service = FakeItemPhotos(photos: photos)
        let model = model(service)
        #expect(!model.canMove(photos[0].id, by: -1))
        #expect(!model.canMove(photos[2].id, by: 1))
        await model.move(photos[0].id, by: -1)
        #expect(service.calls.isEmpty)
        await model.move(photos[1].id, by: 1)
        #expect(service.calls == [.reorder([photos[0].id, photos[2].id, photos[1].id])])
        #expect(ids(model) == [photos[0].id, photos[2].id, photos[1].id])
    }

    @Test
    func `removing a photo asks first, and removes only once she confirmed`() async {
        let service = FakeItemPhotos(photos: photos)
        let model = model(service)
        model.askToRemove(photos[1].id)
        #expect(model.asking?.title == "Remove this photo?")
        #expect(model.asking?.message.contains("A listing that is already on a shop keeps the photos") == true)
        #expect(model.asking?.message.contains("becomes the cover") == false)
        #expect(model.asking?.choices.map(\.removes) == [true])
        // Asked, nothing is removed yet.
        #expect(service.calls.isEmpty)
        #expect(!model.changed)

        await model.remove()
        #expect(service.calls == [.remove(photos[1].id)])
        #expect(ids(model) == [photos[0].id, photos[2].id])
        #expect(model.changed)
        // The same answer is not used twice.
        await model.remove()
        #expect(service.calls.count == 1)
    }

    @Test
    func `removing the cover says the next photo becomes it, and the last photo cannot be removed`() async {
        let service = FakeItemPhotos(photos: photos)
        let model = model(service)
        model.askToRemove(photos[0].id)
        #expect(model.asking?.message.contains("The next photo becomes the cover.") == true)
        await model.remove()
        model.askToRemove(photos[1].id)
        await model.remove()
        #expect(ids(model) == [photos[2].id])
        // One photo left: it stays.
        #expect(!model.canRemove)
        model.asking = nil
        model.askToRemove(photos[2].id)
        #expect(model.asking == nil)
        await model.remove()
        #expect(service.calls.count == 2)
    }

    @Test
    func `photos that were added are read again, until the new ones are ready to show`() async {
        let service = FakeItemPhotos(photos: photos)
        let model = ItemPhotosModel(itemID: Fixtures.itemID, photos: photos, service: service, pause: {})
        #expect(model.room == 21)
        let new = Fixtures.photo(3, status: .processing)
        let ready = Fixtures.photo(3, status: .ready)
        service.answerReads(with: [photos + [new], photos + [new], photos + [ready]])
        await model.photosWereAdded()
        #expect(service.calls == [.photos, .photos, .photos])
        #expect(ids(model) == (photos + [ready]).map(\.id))
        #expect(model.photos.last?.status == .ready)
        #expect(model.changed)
        #expect(model.room == 20)
    }

    @Test
    func `a change the server refuses says why and leaves the photos as they were`() async {
        let service = FakeItemPhotos(photos: photos)
        let model = model(service)
        let refusal = APIFailure(statusCode: 404, code: "not_found", message: "That item is gone.", retryable: false)
        service.fail(with: refusal)
        await model.makeCover(photos[1].id)
        #expect(model.failure == "That item is gone.")
        #expect(ids(model) == photos.map(\.id))
        #expect(!model.changed)
        #expect(!model.isWorking)

        service.fail(with: refusal)
        model.askToRemove(photos[1].id)
        await model.remove()
        #expect(model.failure == "That item is gone.")
        #expect(ids(model) == photos.map(\.id))
        #expect(!model.changed)
    }
}

import APIClient
import DesignSystem
import Foundation
import ListoraAPI
import Observation

/// The photos of an item that is already saved, in Edit: which one is the cover, their order,
/// and removing one. Unlike the item's details, a change here is made at once, since each is its
/// own step on the server; the section says so. Nothing here reaches a shop: a listing that is
/// already there keeps the photos it has.
@MainActor
@Observable
final class ItemPhotosModel {
    let itemID: String
    /// The item's photos in order; the first is the cover.
    private(set) var photos: [Photo]
    /// True once a change reached the server, so the item's screen reads the item again.
    private(set) var changed = false
    /// A change is on its way to the server.
    private(set) var isWorking = false
    /// Why the last change did not go through, safe to show.
    private(set) var failure: String?
    /// The question before a photo is removed, until she answers it.
    var asking: RemovalConfirmation?

    /// The most photos an item can have, as the server counts them.
    static let most = 24

    private let service: any ItemPhotoEditing
    /// The wait between two reads while a new photo is still being made ready.
    private let pause: @Sendable () async -> Void
    /// The photo ``asking`` is about.
    private var toRemove: String?

    init(
        itemID: String,
        photos: [Photo],
        service: any ItemPhotoEditing,
        pause: @escaping @Sendable () async -> Void = { try? await Task.sleep(for: .milliseconds(1500)) },
    ) {
        self.itemID = itemID
        self.photos = photos
        self.service = service
        self.pause = pause
    }

    /// How many more photos the item can take.
    var room: Int {
        max(Self.most - photos.count, 0)
    }

    /// Reads the item's photos again after some were added, and for a short while more until
    /// the new ones are ready to show: a photo just added has no picture to show yet.
    func photosWereAdded() async {
        changed = true
        for attempt in 0 ..< 8 {
            if attempt > 0 {
                await pause()
            }
            guard let read = try? await service.photos(itemID: itemID) else { return }
            photos = read
            if !read.contains(where: { $0.status == .processing }) {
                return
            }
        }
    }

    /// An item keeps at least one photo: the last one cannot be removed.
    var canRemove: Bool {
        photos.count > 1
    }

    /// Whether the photo can move `offset` places (-1 earlier, 1 later).
    func canMove(_ photoID: String, by offset: Int) -> Bool {
        guard let index = photos.firstIndex(where: { $0.id == photoID }) else { return false }
        return photos.indices.contains(index + offset)
    }

    /// Makes the photo the cover: it moves to the front, and the others keep their order.
    func makeCover(_ photoID: String) async {
        guard let index = photos.firstIndex(where: { $0.id == photoID }), index > 0 else { return }
        var order = photos.map(\.id)
        order.insert(order.remove(at: index), at: 0)
        await reorder(to: order)
    }

    /// Moves the photo one place earlier (`offset` -1) or later (1).
    func move(_ photoID: String, by offset: Int) async {
        guard canMove(photoID, by: offset), let index = photos.firstIndex(where: { $0.id == photoID }) else { return }
        var order = photos.map(\.id)
        order.swapAt(index, index + offset)
        await reorder(to: order)
    }

    /// Asks before the photo is removed; nothing is removed until she types the word.
    func askToRemove(_ photoID: String) {
        guard canRemove, !isWorking, let index = photos.firstIndex(where: { $0.id == photoID }) else { return }
        toRemove = photoID
        asking = ReviewRemovals.removePhoto(isCover: index == 0)
    }

    /// Removes the photo she was asked about, once she confirmed.
    func remove() async {
        guard let photoID = toRemove, canRemove, !isWorking else { return }
        toRemove = nil
        isWorking = true
        failure = nil
        defer { isWorking = false }
        do {
            try await service.remove(itemID: itemID, photoID: photoID)
            photos.removeAll { $0.id == photoID }
            changed = true
        } catch {
            failure = error.message
        }
    }

    private func reorder(to order: [String]) async {
        guard !isWorking else { return }
        isWorking = true
        failure = nil
        defer { isWorking = false }
        do {
            photos = try await service.reorder(itemID: itemID, photoIDs: order)
            changed = true
        } catch {
            failure = error.message
        }
    }
}

/// What Edit asks before a removal (``DesignSystem/RemovalConfirmation``): what happens in
/// Listora and on the shops, and what does not. The seller types "remove" before it goes ahead.
enum ReviewRemovals {
    /// Removing one photo of a saved item.
    static func removePhoto(isCover: Bool) -> RemovalConfirmation {
        let next = isCover ? " The next photo becomes the cover." : ""
        return RemovalConfirmation(
            id: "itemEdit.photo.remove.confirm",
            title: "Remove this photo?",
            message: "The photo is deleted from this item in Listora, for good. The item and its other photos "
                + "stay.\(next) A listing that is already on a shop keeps the photos it has there.",
            confirm: "Remove photo",
            keep: "Keep the photo",
        )
    }
}

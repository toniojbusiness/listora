import APIClient
import Foundation
import Observation

/// Photos being added to an item that is already saved: each one picked or taken is prepared as
/// the Add screen prepares it, then added to the item, one after another. A photo that did not
/// go through says why and is tried again with the same keys, so it is never added twice.
@MainActor
@Observable
final class SavedItemPhotosModel {
    enum State: Equatable {
        case waiting
        case adding
        case added
        case failed(String)
    }

    struct Entry: Identifiable, Equatable {
        let id: UUID
        let photo: PreparedPhoto
        let role: PhotoRole
        let keys: SavedItemPhotoKeys
        var state: State
    }

    let itemID: String
    /// How many more photos the item has room for.
    let room: Int
    private(set) var entries: [Entry] = []
    /// How many of the last photos chosen could not be read as photos.
    private(set) var unreadable = 0
    private(set) var isAdding = false

    private let adder: any SavedItemPhotoAdding

    init(itemID: String, room: Int, adder: any SavedItemPhotoAdding) {
        self.itemID = itemID
        self.room = max(room, 0)
        self.adder = adder
    }

    /// How many more photos can still be chosen.
    var roomLeft: Int {
        room - entries.count
    }

    var addedCount: Int {
        entries.count { $0.state == .added }
    }

    var hasFailures: Bool {
        entries.contains {
            if case .failed = $0.state {
                true
            } else {
                false
            }
        }
    }

    /// Photos chosen from the library: prepared off the main actor, then added in order. Those
    /// beyond the item's room are left out; one that is not a readable photo is counted.
    func add(library images: [Data]) async {
        let chosen = Array(images.prefix(roomLeft))
        let prepared = await Task.detached(priority: .userInitiated) {
            chosen.map { try? PhotoPreparation.prepare($0) }
        }.value
        unreadable = prepared.count { $0 == nil }
        await add(prepared.compactMap(\.self).map { ($0, PhotoRole.detail) })
    }

    /// Photos taken with the camera, already prepared, each with the role it was taken as.
    func add(_ shots: [(PreparedPhoto, PhotoRole)]) async {
        for (photo, role) in shots.prefix(roomLeft) {
            entries.append(Entry(id: UUID(), photo: photo, role: role, keys: SavedItemPhotoKeys(), state: .waiting))
        }
        await run()
    }

    /// Tries the photos that did not go through again.
    func retry() async {
        for index in entries.indices {
            if case .failed = entries[index].state {
                entries[index].state = .waiting
            }
        }
        await run()
    }

    private func run() async {
        guard !isAdding else { return }
        isAdding = true
        defer { isAdding = false }
        while let index = entries.firstIndex(where: { $0.state == .waiting }) {
            entries[index].state = .adding
            let entry = entries[index]
            do {
                try await adder.add(entry.photo, role: entry.role, toItem: itemID, keys: entry.keys)
                entries[index].state = .added
            } catch {
                entries[index].state = .failed(error.message)
            }
        }
    }
}

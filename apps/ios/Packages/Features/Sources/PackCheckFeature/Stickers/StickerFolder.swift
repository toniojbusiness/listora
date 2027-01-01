import Foundation

/// Why the folder for saved stickers cannot be used.
enum StickerFolderProblem: Error, Equatable {
    /// The seller has not chosen a folder yet.
    case notChosen
    /// The folder she chose cannot be opened any more: moved, deleted, or its permission is gone.
    case unreachable
}

/// The folder the seller chose for saved stickers (docs/features/pack-check.md, "Saving a sticker
/// as a file"). An app cannot write into Files by itself: she picks the folder once in the
/// system's folder picker, and Listora keeps the permission it was handed.
protocol StickerFolder: Sendable {
    /// The chosen folder's name as Files shows it; nil until one is chosen.
    var name: String? { get }
    /// Remembers the folder the system's picker handed over.
    func choose(_ url: URL) throws
    /// Forgets the folder; the next save asks for one.
    func forget()
    /// Runs `body` with the chosen folder open for writing. Throws ``StickerFolderProblem`` when
    /// there is none or it cannot be opened, and whatever `body` throws.
    func open<Value>(_ body: (URL) throws -> Value) throws -> Value
}

/// The chosen folder as a bookmark in the app's settings: the permission the picker gave lasts
/// across launches, and follows the folder when it is renamed or moved inside Files.
final class BookmarkedStickerFolder: StickerFolder, @unchecked Sendable {
    static let bookmarkKey = "stickers.folderBookmark"
    static let nameKey = "stickers.folderName"

    /// `UserDefaults` is safe to use from any thread.
    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    var name: String? {
        defaults.data(forKey: Self.bookmarkKey) == nil ? nil : defaults.string(forKey: Self.nameKey)
    }

    func choose(_ url: URL) throws {
        let scoped = url.startAccessingSecurityScopedResource()
        defer {
            if scoped {
                url.stopAccessingSecurityScopedResource()
            }
        }
        let bookmark = try url.bookmarkData(
            options: .minimalBookmark,
            includingResourceValuesForKeys: nil,
            relativeTo: nil,
        )
        defaults.set(bookmark, forKey: Self.bookmarkKey)
        defaults.set(Self.shownName(of: url), forKey: Self.nameKey)
    }

    func forget() {
        Self.resetLocalData(defaults: defaults)
    }

    func open<Value>(_ body: (URL) throws -> Value) throws -> Value {
        guard let bookmark = defaults.data(forKey: Self.bookmarkKey) else {
            throw StickerFolderProblem.notChosen
        }
        var isStale = false
        guard let url = try? URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &isStale) else {
            throw StickerFolderProblem.unreachable
        }
        // False for a folder that needs no permission (the app's own); a folder that needs one and
        // did not get it fails the check below or the write.
        let scoped = url.startAccessingSecurityScopedResource()
        defer {
            if scoped {
                url.stopAccessingSecurityScopedResource()
            }
        }
        guard (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true else {
            throw StickerFolderProblem.unreachable
        }
        // A bookmark the system calls stale still opened the folder (it moved); keep a fresh one.
        if isStale,
           let fresh = try? url.bookmarkData(
               options: .minimalBookmark,
               includingResourceValuesForKeys: nil,
               relativeTo: nil,
           )
        {
            defaults.set(fresh, forKey: Self.bookmarkKey)
            defaults.set(Self.shownName(of: url), forKey: Self.nameKey)
        }
        return try body(url)
    }

    static func resetLocalData(defaults: UserDefaults) {
        defaults.removeObject(forKey: bookmarkKey)
        defaults.removeObject(forKey: nameKey)
    }

    /// The folder's name as Files shows it ("On My iPad" for that place itself).
    private static func shownName(of url: URL) -> String {
        (try? url.resourceValues(forKeys: [.localizedNameKey]))?.localizedName ?? url.lastPathComponent
    }
}

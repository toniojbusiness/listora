import Foundation

extension StickerFilePlace {
    /// Code order, client by client: the clients by the letters of their codes, each client's
    /// stickers by number (`JR8`, `JR9`, `JR10`); then any other codes; then the seller's own
    /// stock by its Listora code. The order of a combined PDF and of a summary's folders.
    public static func inCodeOrder(_ lhs: StickerFilePlace, _ rhs: StickerFilePlace) -> Bool {
        if lhs.rank != rhs.rank {
            return lhs.rank < rhs.rank
        }
        if lhs.folder != rhs.folder {
            return lhs.folder < rhs.folder
        }
        // A number has no leading zeros, so the shorter one is the smaller one.
        if lhs.rank == 0, lhs.name.count != rhs.name.count {
            return lhs.name.count < rhs.name.count
        }
        return lhs.name.compare(rhs.name, options: .numeric) == .orderedAscending
    }

    /// Clients first, then other codes, then the seller's own stock.
    private var rank: Int {
        switch folder {
        case Self.ownStockFolder: 2
        case Self.otherCodesFolder: 1
        default: 0
        }
    }
}

/// What a run of saved stickers holds: how many, and how many in each folder. It words the
/// sentence at the run's end and names a combined PDF.
public struct StickerBatchSummary: Equatable, Sendable {
    public struct Group: Equatable, Sendable {
        /// The folder inside "Listora Stickers": `JR`, or "My stock".
        public let folder: String
        public let count: Int
    }

    /// The folders in code order, each with how many stickers it got.
    public let groups: [Group]

    public init(_ places: [StickerFilePlace]) {
        var counts: [String: Int] = [:]
        for place in places {
            counts[place.folder, default: 0] += 1
        }
        let first = Dictionary(places.map { ($0.folder, $0) }, uniquingKeysWith: { first, _ in first })
        groups = first.values.sorted(by: StickerFilePlace.inCodeOrder).map {
            Group(folder: $0.folder, count: counts[$0.folder] ?? 0)
        }
    }

    public var count: Int {
        groups.reduce(0) { $0 + $1.count }
    }

    /// "42 stickers", "1 sticker".
    public static func stickers(_ count: Int) -> String {
        count == 1 ? "1 sticker" : "\(count) stickers"
    }

    /// "Saved 42 stickers: 30 in JR, 12 in TW." With one folder, "Saved 30 stickers in JR."
    public var sentence: String {
        guard let only = groups.first, groups.count == 1 else {
            let folders = groups.map { "\($0.count) in \($0.folder)" }.joined(separator: ", ")
            return "Saved \(Self.stickers(count)): \(folders)."
        }
        return "Saved \(Self.stickers(count)) in \(only.folder)."
    }

    /// The name of one PDF that holds them all, for what it holds and the day:
    /// `42 stickers - JR, TW - 2026-12-22` (`.pdf` is the caller's). More than four folders are
    /// "JR, TW, AB, CD and 3 more", so the name stays one a file can have.
    public func fileName(on day: Date, calendar: Calendar = .current) -> String {
        let shown = groups.prefix(4).map(\.folder).joined(separator: ", ")
        let folders = groups.count > 4 ? "\(shown) and \(groups.count - 4) more" : shown
        let parts = calendar.dateComponents([.year, .month, .day], from: day)
        let date = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        return [Self.stickers(count), folders, date].filter { !$0.isEmpty }.joined(separator: " - ")
    }
}

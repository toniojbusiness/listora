import APIClient
import Foundation

/// What to make: the small backup, or the full one locked with a password.
enum BackupRequest: Equatable, Sendable {
    case small
    case full(password: String)

    var kind: BackupKind {
        switch self {
        case .small: .small
        case .full: .full
        }
    }
}

/// What a backup being made is doing, for the screen.
enum BackupProgress: Equatable, Sendable {
    /// Asking Listora for the records.
    case reading
    /// Getting the photos: `done` of `total` are on the device.
    case photos(done: Int, total: Int)
    /// Writing and locking the zip.
    case writing
}

/// A backup that was made: a zip on this device.
struct BuiltBackup: Equatable, Sendable {
    let url: URL
    let kind: BackupKind
    let byteCount: Int
    let photoCount: Int
    /// Photos that were deleted while the backup was being made. The zip's
    /// `Photos left out.txt` names them.
    let photosLeftOut: Int
}

/// Why a backup was not made. Nothing is left behind: a backup is whole or it is not there.
enum BackupFailure: Error, Equatable, Sendable {
    /// Listora did not answer with the records.
    case api(APIFailure)
    /// A photo could not be reached. The photos already fetched are kept for the next try.
    case photosUnreachable
    /// A page of a client's signed agreement could not be read now.
    case agreementsUnreachable
    /// The device has less free space than the backup needs.
    case noSpace(neededBytes: Int)
    /// The zip could not be written.
    case file(String)
    case cancelled

    /// A sentence for the seller.
    var message: String {
        switch self {
        case let .api(failure):
            failure.message
        case .photosUnreachable:
            "Couldn't get all your photos. Check that you are online and try again: "
                + "the photos already fetched are kept."
        case .agreementsUnreachable:
            "Couldn't get your clients' signed agreements. Check that you are online and try again."
        case let .noSpace(neededBytes):
            "This backup needs about \(BackupFormat.size(neededBytes)) of free space on this device. "
                + "Free some space and try again."
        case .file:
            "The backup file couldn't be written on this device. Try again."
        case .cancelled:
            "The backup was stopped."
        }
    }
}

/// Makes a backup: reads its files from Listora, fetches the full one's photos, and writes the
/// zip on this device, locked with the password for the full one. The password is used here and
/// nowhere else: it is never sent anywhere.
///
/// Photos are fetched into `stagingDirectory` first, each under its own checksum, and the zip is
/// written from there. So a backup that was interrupted (no connection, the app closed) picks up
/// where it stopped, and the staged photos are deleted once a backup is made.
///
/// The pages of the clients' signed agreements (docs/features/clients.md) are never staged: each
/// is read signed in while the zip is written and goes straight into it, so no page is on this
/// device outside the locked zip. Only the full backup has any.
struct BackupBuilder: Sendable {
    /// How many photos are fetched at once.
    static let photosAtOnce = 4
    static let leftOutFileName = "Photos left out.txt"

    let service: any BackupService
    let photos: any BackupPhotoSource
    let stagingDirectory: URL
    var timeZone: @Sendable () -> String = { TimeZone.current.identifier }
    var now: @Sendable () -> Date = { Date() }
    /// The free space at a place on disk, in bytes; nil when the system does not say.
    var freeSpace: @Sendable (URL) -> Int? = BackupBuilder.systemFreeSpace
    /// The lock for a password; tests give one with fixed salts.
    var encryption: @Sendable (String) -> ZipEncryption = { ZipEncryption(password: $0) }

    /// Makes the backup and puts its zip in `directory`, under the name the server gave it. A
    /// zip of that name already there is replaced.
    func build(
        _ request: BackupRequest,
        into directory: URL,
        progress: @escaping @Sendable (BackupProgress) -> Void = { _ in },
    ) async throws(BackupFailure) -> BuiltBackup {
        progress(.reading)
        let contents: BackupContents
        do {
            contents = try await service.contents(of: request.kind, timeZone: timeZone())
        } catch {
            throw .api(error)
        }
        try checkCancelled()
        try prepare(directory)
        try prepare(stagingDirectory)
        try checkSpace(for: contents, in: directory)

        let staged = try await stage(contents.photos, progress: progress)
        try checkCancelled()

        progress(.writing)
        let leftOut = contents.photos.filter { staged[$0.sha256] == nil }
        let url = directory.appending(path: Self.safeFileName(contents.fileName))
        let byteCount = try await write(contents, staged: staged, leftOut: leftOut, request: request, to: url)
        // The photos are in the zip now; the staged copies would only take space.
        try? FileManager.default.removeItem(at: stagingDirectory)
        return BuiltBackup(
            url: url,
            kind: request.kind,
            byteCount: byteCount,
            photoCount: contents.photos.count - leftOut.count,
            photosLeftOut: leftOut.count,
        )
    }

    // MARK: Photos

    /// Fetches every photo not staged yet, a few at once, and answers where each one is, by
    /// checksum. A photo that is gone, or that is not the file the server named, has no entry.
    private func stage(
        _ photos: [BackupPhoto],
        progress: @escaping @Sendable (BackupProgress) -> Void,
    ) async throws(BackupFailure) -> [String: URL] {
        guard !photos.isEmpty else { return [:] }
        var staged: [String: URL] = [:]
        var done = 0
        progress(.photos(done: 0, total: photos.count))
        let outcome: Result<Void, BackupFailure> = await withTaskGroup(of: StageOutcome.self) { group in
            var waiting = photos.makeIterator()
            for photo in photos.prefix(Self.photosAtOnce) {
                _ = waiting.next()
                group.addTask { await stageOne(photo) }
            }
            while let result = await group.next() {
                switch result {
                case let .staged(sha256, url):
                    staged[sha256] = url
                case .gone:
                    break
                case .unreachable:
                    group.cancelAll()
                    return .failure(.photosUnreachable)
                case let .failed(reason):
                    group.cancelAll()
                    return .failure(.file(reason))
                }
                done += 1
                progress(.photos(done: done, total: photos.count))
                if Task.isCancelled {
                    group.cancelAll()
                    return .failure(.cancelled)
                }
                if let photo = waiting.next() {
                    group.addTask { await stageOne(photo) }
                }
            }
            return .success(())
        }
        try outcome.get()
        return staged
    }

    private enum StageOutcome: Sendable {
        case staged(sha256: String, url: URL)
        /// Deleted since the backup was listed, or not the file the server named.
        case gone
        case unreachable
        case failed(String)
    }

    private func stageOne(_ photo: BackupPhoto) async -> StageOutcome {
        let url = stagingDirectory.appending(path: "\(photo.sha256).jpg")
        if Self.fileSize(at: url) == photo.byteSize {
            return .staged(sha256: photo.sha256, url: url)
        }
        guard !Task.isCancelled else { return .unreachable }
        let data: Data?
        do {
            data = try await photos.photo(at: photo.url)
        } catch {
            return .unreachable
        }
        guard let data, photo.matches(data) else { return .gone }
        do {
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            return .failed(error.localizedDescription)
        }
        return .staged(sha256: photo.sha256, url: url)
    }

    // MARK: The zip

    /// Writes the zip beside its place and moves it there when it is whole.
    private func write(
        _ contents: BackupContents,
        staged: [String: URL],
        leftOut: [BackupPhoto],
        request: BackupRequest,
        to url: URL,
    ) async throws(BackupFailure) -> Int {
        let partial = url.deletingLastPathComponent().appending(path: ".\(UUID().uuidString).partial")
        defer { try? FileManager.default.removeItem(at: partial) }
        let made = now()
        do {
            var lock: ZipEncryption?
            if case let .full(password) = request {
                lock = encryption(password)
            }
            let writer = try ZipArchiveWriter(url: partial, encryption: lock)
            for file in contents.files {
                try writer.add(path: file.name, data: Data(file.content.utf8), modified: made, compresses: true)
            }
            if !leftOut.isEmpty {
                let note = Self.leftOutNote(leftOut)
                try writer.add(path: Self.leftOutFileName, data: Data(note.utf8), modified: made, compresses: true)
            }
            try addPhotos(contents.photos, staged: staged, to: writer, modified: made)
            // Only a locked zip takes a page of a signed agreement.
            if lock != nil {
                try await addAgreementPages(contents.agreementPages, to: writer, modified: made)
            }
            try writer.finish()
            let byteCount = Int(writer.byteCount)
            try place(partial, at: url, made: made)
            return byteCount
        } catch let failure as BackupFailure {
            throw failure
        } catch let failure as ZipFailure {
            throw .file(String(describing: failure))
        } catch {
            throw .file(error.localizedDescription)
        }
    }

    private func addPhotos(
        _ photos: [BackupPhoto],
        staged: [String: URL],
        to writer: ZipArchiveWriter,
        modified: Date,
    ) throws {
        for photo in photos {
            guard let source = staged[photo.sha256] else { continue }
            try checkCancelled()
            let data: Data
            do {
                data = try Data(contentsOf: source)
            } catch {
                throw BackupFailure.file(error.localizedDescription)
            }
            try writer.add(path: photo.path, data: data, modified: modified)
        }
    }

    /// Moves the finished zip to its place, over one of the same name. The file is dated when
    /// the backup was made: the weekly rule reads that date.
    private func place(_ partial: URL, at url: URL, made: Date) throws(BackupFailure) {
        try? FileManager.default.setAttributes(
            [
                .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication,
                .creationDate: made,
                .modificationDate: made,
            ],
            ofItemAtPath: partial.path,
        )
        try? FileManager.default.removeItem(at: url)
        do {
            try FileManager.default.moveItem(at: partial, to: url)
        } catch {
            throw .file(error.localizedDescription)
        }
    }

    /// The note a zip gets when photos were deleted while it was being made.
    static func leftOutNote(_ photos: [BackupPhoto]) -> String {
        let lines = [
            photos.count == 1
                ? "1 photo was deleted while this backup was being made, so it is not in it:"
                : "\(photos.count) photos were deleted while this backup was being made, so they are not in it:",
            "",
        ] + photos.map(\.path)
        return lines.joined(separator: "\r\n") + "\r\n"
    }

    // MARK: Checks

    func checkCancelled() throws(BackupFailure) {
        if Task.isCancelled {
            throw .cancelled
        }
    }

    private func prepare(_ directory: URL) throws(BackupFailure) {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            throw .file(error.localizedDescription)
        }
    }

    /// The backup needs its photos twice while it is made (staged, then in the zip), less what
    /// is staged already, the agreements' pages once, and a little room for the sheets.
    private func checkSpace(for contents: BackupContents, in directory: URL) throws(BackupFailure) {
        let photoBytes = contents.photos.reduce(0) { $0 + $1.byteSize }
        let stagedBytes = contents.photos.reduce(0) { total, photo in
            let size = Self.fileSize(at: stagingDirectory.appending(path: "\(photo.sha256).jpg"))
            return size == photo.byteSize ? total + photo.byteSize : total
        }
        let textBytes = contents.files.reduce(0) { $0 + $1.content.utf8.count }
        // The agreements' pages are written once: they go straight into the zip.
        let agreementBytes = contents.agreementPages.reduce(0) { $0 + $1.byteSize }
        let needed = 2 * photoBytes - stagedBytes + textBytes + agreementBytes + Self.spaceMargin
        if let free = freeSpace(directory), free < needed {
            throw .noSpace(neededBytes: needed)
        }
    }

    /// Room left for the system once the backup is written.
    private static let spaceMargin = 50_000_000

    static let systemFreeSpace: @Sendable (URL) -> Int? = { url in
        let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage.map { Int(clamping: $0) }
    }

    static func fileSize(at url: URL) -> Int? {
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        return (attributes?[.size] as? NSNumber)?.intValue
    }

    /// The server's name without any folder, always ending in `.zip`.
    static func safeFileName(_ name: String) -> String {
        let base = name
            .split(whereSeparator: { $0 == "/" || $0 == "\\" || $0 == ":" })
            .last
            .map(String.init) ?? ""
        let trimmed = base.trimmingCharacters(in: .whitespacesAndNewlines.union(.init(charactersIn: ".")))
        let stem = trimmed.isEmpty ? "Listora backup" : trimmed
        return stem.lowercased().hasSuffix(".zip") ? stem : "\(stem).zip"
    }
}

/// How the backup screens write sizes and days.
enum BackupFormat {
    /// `412 MB`, `1.8 GB`: a file's size as Files shows it.
    static func size(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }
}

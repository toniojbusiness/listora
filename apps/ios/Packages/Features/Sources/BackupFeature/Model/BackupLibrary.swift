import Foundation

/// The full backups kept on this device, in one folder per signed-in person
/// (`Documents/Backups/<account>`), so they are in the device's own backup and can be shown in
/// Files. The folder is the record: no list is kept beside it, so a copy the seller deletes in
/// Files is simply gone here too.
struct BackupLibrary: Sendable {
    /// Where the zips are.
    let directory: URL

    /// Where every person's backups are, under the app's Documents.
    static var root: URL {
        URL.documentsDirectory.appending(path: "Backups", directoryHint: .isDirectory)
    }

    /// The default place for an account's backups.
    static func directory(forAccount account: String) -> URL {
        root.appending(path: account, directoryHint: .isDirectory)
    }

    /// The zips there, newest first. Files still being written (`.partial`) are not listed.
    func copies() -> [BackupCopy] {
        let keys: [URLResourceKey] = [.creationDateKey, .fileSizeKey, .isRegularFileKey]
        let urls = (try? FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles],
        )) ?? []
        return urls.compactMap { url -> BackupCopy? in
            guard url.pathExtension.lowercased() == "zip",
                  let values = try? url.resourceValues(forKeys: Set(keys)),
                  values.isRegularFile == true,
                  let madeAt = values.creationDate
            else {
                return nil
            }
            return BackupCopy(url: url, madeAt: madeAt, byteCount: values.fileSize ?? 0)
        }
        .sorted { $0.madeAt > $1.madeAt }
    }

    /// Deletes all but the newest ``WeeklyBackup/kept`` copies, and what an interrupted backup
    /// left half-written.
    func prune() {
        for copy in WeeklyBackup.toPrune(copies()) {
            try? FileManager.default.removeItem(at: copy.url)
        }
        let all = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        for url in all where url.pathExtension == "partial" {
            try? FileManager.default.removeItem(at: url)
        }
    }

    func delete(_ copy: BackupCopy) {
        try? FileManager.default.removeItem(at: copy.url)
    }
}

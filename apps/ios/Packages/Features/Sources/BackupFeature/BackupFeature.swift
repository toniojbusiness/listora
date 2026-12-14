/// Backup (docs/features/backups.md): "Back up now" and the weekly copy of the seller's records,
/// as files that open without Listora. The app wires it in `AppDependencies+Backup.swift`.
///
/// - `Zip/`: the zip writer and its AES-256 lock, the standard password-protected zip.
/// - `Service/`: the two reads of the backups API, which answer a backup's files and photos,
///   and the read of one page of a client's signed agreement, for the full backup only.
/// - `Model/`: the builder that fetches the photos and writes the zip on this device, the
///   password's rules and where it is kept, the weekly rules, the copies kept on the device,
///   and the screen's model.
/// - `Views/`: the Backup screen of Settings > Business and its password sheet.
public enum BackupFeature {}

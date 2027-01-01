import Core
import DesignSystem
import Foundation
import Observation
import UIKit

/// Makes a sticker's PDF and writes it into the chosen folder, off the main thread. The PDF comes
/// from ``StickerSheet``, the one place every sticker is made, so the file holds exactly what
/// "Print sticker" prints for that item and format.
struct StickerSaver: Sendable {
    let folder: any StickerFolder
    var make: @Sendable ([StickerRequest], StickerFormat) -> Data = { StickerSheet.pdf($0, format: $1) }

    @concurrent
    func pdf(of sticker: StickerRequest, format: StickerFormat) async -> Data {
        make([sticker], format)
    }

    @concurrent
    func write(_ pdf: Data, of sticker: StickerRequest) async throws -> StickerFiles.Saved {
        try folder.open { chosen in try StickerFiles.save(pdf, of: sticker, in: chosen) }
    }

    /// Many stickers in one PDF, in the order given: on a roll a page each, on a letter sheet 30
    /// to a page.
    @concurrent
    func pdf(of stickers: [StickerRequest], format: StickerFormat) async -> Data {
        make(stickers, format)
    }

    /// Writes a PDF of many stickers into "Listora Stickers" itself, under `name`.
    @concurrent
    func write(_ pdf: Data, named name: String) async throws -> URL {
        try folder.open { chosen in try StickerFiles.save(pdf, named: name, in: chosen) }
    }
}

/// Saving an item's sticker as a file (docs/features/pack-check.md, "Saving a sticker as a
/// file"): one tap on "Save sticker" in a list writes `Listora Stickers/JR/8.pdf` into the folder
/// the seller chose once, and says where it went. Nothing of the item changes: the item is read,
/// never written.
///
/// One model for the whole app, shown by ``StickerSaveHost``: the question before the first save,
/// the system's folder picker, the note once a sticker is saved, and, when the folder cannot be
/// opened any more, the system's save menu with the file's name filled in.
@MainActor
@Observable
public final class StickerSaveModel {
    /// A sticker to save by hand in the system's save menu, when the folder cannot be opened.
    struct Export: Identifiable, Equatable {
        let id = UUID()
        let fileName: String
        let pdf: Data
    }

    /// What the seller is asked or told in an alert.
    enum Alert: Identifiable, Equatable {
        /// Before the first save: where stickers should go.
        case chooseFolder
        /// The folder she chose cannot be opened or written; `reason` is the system's own, when it
        /// gave one. With a sticker in hand, it can be saved by hand this time.
        case folderLost(Export?, reason: String?)
        /// The picker's folder could not be kept.
        case folderRefused
        /// The item's own name holds a sticker that is not this item's, so this one is beside it.
        case savedBeside(StickerFiles.Saved)
        /// The sticker was not made: the item could not be read.
        case notSaved(String)

        var id: String {
            switch self {
            case .chooseFolder: "chooseFolder"
            case let .folderLost(export, _): "folderLost.\(export?.id.uuidString ?? "")"
            case .folderRefused: "folderRefused"
            case let .savedBeside(saved): "savedBeside.\(saved.path)"
            case let .notSaved(message): "notSaved.\(message)"
            }
        }
    }

    /// How the folder is picked: the system's picker, or in UI tests a folder handed over at once.
    enum FolderPicker: Sendable {
        case system
        case scripted(URL)
    }

    /// The chosen folder's name as Files shows it; nil until one is chosen.
    public private(set) var folderName: String?
    var alert: Alert?
    /// The system's folder picker is asked for.
    var isPickingFolder = false
    /// The system's save menu is asked for, with this file.
    var export: Export?
    var toast: Toast?
    /// The hosts on screen, in the order they appeared; the last one shows the alerts and pickers.
    var hosts: [UUID] = []
    /// Many stickers at once (the selection bar's "Save stickers"), while its sheet shows.
    var bulk: StickerBulkSaveModel?
    /// What goes on once a folder is chosen: the save that asked for it.
    private var resume: (@MainActor () async -> Void)?

    let saver: StickerSaver
    /// The label size every sticker is made in.
    let size: StickerSizeModel
    /// Prints the one PDF of many stickers, from its summary.
    let printer: any LabelPrinter
    private let folder: any StickerFolder
    private let picker: FolderPicker
    private let openURL: @MainActor (URL) async -> Bool

    init(
        folder: any StickerFolder,
        size: StickerSizeModel,
        printer: any LabelPrinter = ScriptedPrinter(),
        picker: FolderPicker = .system,
        make: (@Sendable ([StickerRequest], StickerFormat) -> Data)? = nil,
        openURL: @escaping @MainActor (URL) async -> Bool = { await UIApplication.shared.open($0) },
    ) {
        self.folder = folder
        self.size = size
        self.printer = printer
        self.picker = picker
        self.openURL = openURL
        var saver = StickerSaver(folder: folder)
        if let make {
            saver.make = make
        }
        self.saver = saver
        folderName = folder.name
    }

    /// The label size she chose on the Print sticker screen or in Settings.
    var format: StickerFormat {
        size.format
    }

    /// Saves one item's sticker. It returns once the file is written, or once what stands in the
    /// way is on screen (the first save's question, a folder that cannot be opened).
    public func save(_ source: StickerSource) async {
        guard hasFolder else {
            askForFolder { [weak self] in await self?.save(source) }
            return
        }
        let sticker: StickerRequest
        do {
            sticker = try await source.read()
        } catch {
            alert = .notSaved("Listora couldn't read \(source.name) to make its sticker. \(error.message)")
            return
        }
        let pdf = await saver.pdf(of: sticker, format: format)
        do {
            let saved = try await saver.write(pdf, of: sticker)
            if saved.isBesideAnother {
                alert = .savedBeside(saved)
            } else {
                toast = Toast("Saved to \(saved.path)", action: showAction(for: saved))
            }
        } catch {
            let export = Export(fileName: StickerFilePlace(sticker).fileName(), pdf: pdf)
            folderFailed(error, export: export) { [weak self] in await self?.save(source) }
        }
    }

    /// Whether a folder was chosen (it may still be one that cannot be opened).
    var hasFolder: Bool {
        folder.name != nil
    }

    /// Asks where stickers should go, before the first save; `resume` goes on once there is a
    /// folder.
    func askForFolder(then resume: @escaping @MainActor () async -> Void) {
        self.resume = resume
        alert = .chooseFolder
    }

    /// The folder could not be opened or refused a file: says so, and offers the ways on. With
    /// `export`, the file in hand can be saved by hand; `resume` goes on once the folder is chosen
    /// again.
    func folderFailed(_ error: any Error, export: Export?, then resume: @escaping @MainActor () async -> Void) {
        self.resume = resume
        if case StickerFolderProblem.notChosen = error {
            folderName = nil
            alert = .chooseFolder
        } else if error is StickerFolderProblem {
            alert = .folderLost(export, reason: nil)
        } else {
            alert = .folderLost(export, reason: error.localizedDescription)
        }
    }

    /// Many stickers at once: opens the sheet that asks how (a file each, or one PDF) and saves
    /// them all.
    public func saveAll(_ sources: [StickerSource]) {
        guard !sources.isEmpty else { return }
        bulk = StickerBulkSaveModel(sources: sources, saving: self)
    }

    /// Opens the folder picker (the first save's "Choose a folder", "Choose the folder again", and
    /// Settings' "Choose a folder").
    func pickFolder() {
        switch picker {
        case .system:
            isPickingFolder = true
        case let .scripted(url):
            Task { await folderPicked(.success(url)) }
        }
    }

    /// What the folder picker handed over; then the stickers that waited for it are saved.
    func folderPicked(_ result: Result<URL, any Error>) async {
        guard case let .success(url) = result else {
            resume = nil
            return
        }
        do {
            if case .scripted = picker {
                try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            }
            try folder.choose(url)
        } catch {
            alert = .folderRefused
            return
        }
        folderName = folder.name
        let resume = resume
        self.resume = nil
        await resume?()
    }

    /// The question or the picker was closed without a folder: nothing waits any more.
    func cancelWaiting() {
        resume = nil
    }

    /// Saving by hand instead (the folder cannot be opened): the system's save menu.
    func saveByHand(_ export: Export) {
        resume = nil
        self.export = export
    }

    /// The save menu closed, with the place she saved to or an error.
    func exportFinished(_ result: Result<URL, any Error>, of export: Export) {
        switch result {
        case .success:
            toast = Toast("Saved \(export.fileName)")
        case let .failure(error):
            alert = .notSaved("\(export.fileName) was not saved. \(error.localizedDescription)")
        }
    }

    /// Opens Files at the folder a sticker was saved in.
    func show(_ saved: StickerFiles.Saved) {
        show(
            folder: saved.url.deletingLastPathComponent(),
            named: "\(StickerFilePlace.rootFolder)/\(saved.place.folder)",
        )
    }

    /// Opens Files at "Listora Stickers" (Settings' "Show in Files").
    func showFolder() {
        let root = try? folder.open { chosen in StickerFiles.root(in: chosen) }
        guard let root else {
            folderName = folder.name
            alert = .folderLost(nil, reason: nil)
            return
        }
        show(folder: root, named: StickerFilePlace.rootFolder)
    }

    private func show(folder: URL, named name: String) {
        Task {
            // Files' own link to a folder: the folder's path under another scheme.
            let link = URL(string: folder.absoluteString.replacingOccurrences(
                of: "file://",
                with: "shareddocuments://",
            ))
            if let link, await openURL(link) {
                return
            }
            toast = Toast("Open the Files app and look in \(name).", tone: .neutral)
        }
    }

    private func showAction(for saved: StickerFiles.Saved) -> Toast.Action {
        Toast.Action("Show", identifier: "sticker.saved.show") { [weak self] in self?.show(saved) }
    }

    /// Forgets the chosen folder (`LISTORA_RESET_LOCAL_DATA`), and empties the folder UI tests save
    /// into, so each run starts at the first save's question.
    static func resetLocalData(defaults: UserDefaults) {
        BookmarkedStickerFolder.resetLocalData(defaults: defaults)
        try? FileManager.default.removeItem(at: scriptedFolder)
    }

    /// Where UI tests save stickers (`LISTORA_SCRIPTED_PRINTING`), in place of a picked folder.
    static let scriptedFolder = URL.temporaryDirectory.appending(
        path: "Scripted sticker folder",
        directoryHint: .isDirectory,
    )
}

extension StickerFormat {
    /// Where the chosen label size is kept, by the Print sticker screen and by Settings.
    static let storageKey = "packCheck.stickerFormat"

    /// The label size the seller chose; the 2.25 × 1.25 in roll until she chooses.
    static func chosen(in defaults: UserDefaults) -> StickerFormat {
        defaults.string(forKey: storageKey).flatMap(StickerFormat.init(rawValue:)) ?? .roll225x125
    }
}

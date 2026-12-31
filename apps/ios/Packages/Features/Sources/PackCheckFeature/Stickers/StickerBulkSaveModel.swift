import Core
import Foundation
import Observation

/// Many stickers saved in one action (docs/features/pack-check.md, "Saving many stickers"): the
/// chosen items' stickers as a file each, every one in its client's folder, or all of them in one
/// PDF to print. A few items are read at once; every PDF is made and written off the main
/// thread, so several hundred stickers never hold the app. Nothing of an item changes: each is
/// read, never written.
@MainActor
@Observable
final class StickerBulkSaveModel: Identifiable {
    /// What is saved.
    enum Kind: String, CaseIterable, Identifiable, Sendable {
        /// A file for each sticker, in its client's folder.
        case files
        /// All of them in one PDF, in code order, client by client.
        case onePDF

        var id: String {
            rawValue
        }
    }

    enum Phase: Equatable {
        case choosing
        case running
        case finished
    }

    /// A sticker that was not saved, and why, in a sentence.
    struct Failure: Identifiable, Equatable {
        /// The item's id.
        let id: String
        /// What the sentence calls the item: its client code, or its title.
        let name: String
        let reason: String
    }

    /// One PDF of many stickers, once written.
    struct Combined: Equatable {
        /// How many stickers it holds.
        let count: Int
        /// `Listora Stickers/42 stickers - JR, TW - 2026-12-22.pdf`.
        let path: String
        let url: URL
        /// What was written, to print it from here.
        let pdf: Data
    }

    /// The stickers asked for, in the order they were chosen.
    let sources: [StickerSource]
    /// A file each, until she chooses one PDF.
    var kind = Kind.files
    private(set) var phase = Phase.choosing
    /// How many stickers are done with (saved or not), of ``inRun``, while it runs.
    private(set) var done = 0
    /// How many stickers this run is for: all of them, or the ones Try again is for.
    private(set) var inRun = 0
    /// Every file saved, across Try again.
    private(set) var saved: [StickerFiles.Saved] = []
    /// The one PDF, when that is what was asked for.
    private(set) var combined: Combined?
    /// The stickers the last run could not save, each with why.
    private(set) var failures: [Failure] = []
    /// The one PDF went to the printer.
    private(set) var isPrinted = false
    private(set) var isPrinting = false
    /// She stopped the run before it was through.
    private(set) var wasStopped = false

    private unowned let saving: StickerSaveModel
    private let now: @MainActor () -> Date
    private var task: Task<Void, Never>?
    /// The ids of the items whose file is saved.
    private var savedIDs: Set<String> = []

    /// How many items are read at once.
    static let parallel = 4

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(sources: [StickerSource], saving: StickerSaveModel, now: @escaping @MainActor () -> Date = { Date() }) {
        self.sources = sources
        self.saving = saving
        self.now = now
    }

    var total: Int {
        sources.count
    }

    /// The stickers still to save: all of them at first, then the ones that failed or were not
    /// reached. One PDF is made whole, so it is all of them until a PDF holds every one.
    var remaining: [StickerSource] {
        switch kind {
        case .files: sources.filter { !savedIDs.contains($0.id) }
        case .onePDF: combined == nil || !failures.isEmpty ? sources : []
        }
    }

    /// The one line that says how far the run is.
    var progressLine: String {
        let next = min(done + 1, inRun)
        switch kind {
        case .files: return "Saving \(next) of \(inRun) stickers"
        case .onePDF:
            return done < inRun
                ? "Reading \(next) of \(inRun) items"
                : "Making one PDF of \(StickerBatchSummary.stickers(inRun))"
        }
    }

    /// What was saved, in one sentence: "Saved 42 stickers: 30 in JR, 12 in TW."
    var summary: String {
        if let combined {
            return "Saved \(StickerBatchSummary.stickers(combined.count)) in one PDF: \(combined.path)"
        }
        guard !saved.isEmpty else { return "No sticker was saved." }
        return StickerBatchSummary(saved.map(\.place)).sentence
    }

    /// How many stickers were left unsaved because she stopped, not because they failed.
    var notReached: Int {
        wasStopped ? max(0, remaining.count - failures.count) : 0
    }

    /// The files saved beside a file of the same name that is not their item's sticker.
    var savedBeside: [StickerFiles.Saved] {
        saved.filter(\.isBesideAnother)
    }

    /// Starts saving what is left, in the chosen kind. Before the first save it asks for the
    /// folder, and goes on once there is one.
    func start() {
        guard phase != .running else { return }
        guard saving.hasFolder else {
            saving.askForFolder { [weak self] in self?.start() }
            return
        }
        let sources = remaining
        guard !sources.isEmpty else {
            phase = .finished
            return
        }
        phase = .running
        done = 0
        inRun = sources.count
        failures = []
        isPrinted = false
        wasStopped = false
        task = Task { [weak self] in
            switch self?.kind {
            case .files: await self?.saveFiles(sources)
            case .onePDF: await self?.saveOnePDF(sources)
            case nil: break
            }
        }
    }

    /// Stops the run: the stickers already saved stay, the ones under way finish, and no other is
    /// started.
    func stop() {
        guard phase == .running else { return }
        wasStopped = true
        task?.cancel()
    }

    /// Prints the one PDF through the system's print sheet: the file just saved, as it is.
    func printCombined() async {
        guard let combined, !isPrinting else { return }
        isPrinting = true
        isPrinted = await saving.printer.print(combined.pdf, jobName: combined.url.lastPathComponent)
        isPrinting = false
    }

    /// Waits for the run to end (tests).
    func wait() async {
        await task?.value
    }

    // MARK: A file each

    /// How one sticker went.
    private enum Outcome: Sendable {
        case saved(id: String, StickerFiles.Saved)
        case failed(Failure)
        /// The folder cannot be opened: the whole run stops and says so once.
        case folderLost(any Error)
        /// She stopped the run while this one was under way: not saved, and no failure of its own.
        case stopped
    }

    private func saveFiles(_ sources: [StickerSource]) async {
        let saver = saving.saver
        let format = saving.format
        var lost: (any Error)?
        // A few at a time, as the list's other changes for many items run (`BulkActionModel`).
        var queue = sources[...]
        await withTaskGroup(of: Outcome.self) { group in
            for _ in 0 ..< Self.parallel {
                guard let next = queue.popFirst() else { break }
                group.addTask { await Self.saveFile(of: next, saver: saver, format: format) }
            }
            for await outcome in group {
                done += 1
                switch outcome {
                case let .saved(id, file):
                    savedIDs.insert(id)
                    saved.append(file)
                case let .failed(failure):
                    failures.append(failure)
                case let .folderLost(error):
                    lost = lost ?? error
                case .stopped:
                    break
                }
                // After Stop, or once the folder is lost, no other sticker is started.
                if !Task.isCancelled, lost == nil, let next = queue.popFirst() {
                    group.addTask { await Self.saveFile(of: next, saver: saver, format: format) }
                }
            }
        }
        task = nil
        if let lost {
            // Back to the choice, with the ways on: nothing is lost, and what was saved stays.
            phase = .choosing
            saving.folderFailed(lost, export: nil) { [weak self] in self?.start() }
        } else {
            phase = .finished
        }
    }

    /// One sticker from its item to its file. Not the main actor's: the read waits on the server,
    /// and the PDF and the file are the saver's, off the main thread.
    nonisolated private static func saveFile(
        of source: StickerSource,
        saver: StickerSaver,
        format: StickerFormat,
    ) async -> Outcome {
        let sticker: StickerRequest
        do {
            sticker = try await source.read()
        } catch {
            // A read cut short by Stop is not a failure to tell her about.
            return Task.isCancelled
                ? .stopped
                : .failed(Failure(id: source.id, name: source.name, reason: error.message))
        }
        let pdf = await saver.pdf(of: sticker, format: format)
        do {
            return try await .saved(id: source.id, saver.write(pdf, of: sticker))
        } catch let problem as StickerFolderProblem {
            return .folderLost(problem)
        } catch {
            return .failed(Failure(id: source.id, name: source.name, reason: error.localizedDescription))
        }
    }

    // MARK: One PDF

    private func saveOnePDF(_ sources: [StickerSource]) async {
        let stickers = await read(sources)
        task = nil
        guard !Task.isCancelled, !wasStopped, !stickers.isEmpty else {
            phase = .finished
            return
        }
        // Code order, client by client; two items of one place keep the order they were chosen in.
        let ordered = stickers.enumerated().sorted { lhs, rhs in
            let (left, right) = (StickerFilePlace(lhs.element), StickerFilePlace(rhs.element))
            if left == right {
                return lhs.offset < rhs.offset
            }
            return StickerFilePlace.inCodeOrder(left, right)
        }
        .map(\.element)
        let name = StickerBatchSummary(ordered.map(StickerFilePlace.init)).fileName(on: now())
        let pdf = await saving.saver.pdf(of: ordered, format: saving.format)
        do {
            let url = try await saving.saver.write(pdf, named: name)
            combined = Combined(
                count: ordered.count,
                path: "\(StickerFilePlace.rootFolder)/\(url.lastPathComponent)",
                url: url,
                pdf: pdf,
            )
            phase = .finished
        } catch {
            // The PDF is in hand: it can be saved by hand, or again once the folder is chosen.
            phase = .choosing
            let export = StickerSaveModel.Export(fileName: "\(name).pdf", pdf: pdf)
            saving.folderFailed(error, export: export) { [weak self] in self?.start() }
        }
    }

    /// One item's sticker, with its place among the chosen ones.
    nonisolated private static func read(
        _ source: StickerSource,
        at index: Int,
    ) async -> (Int, Result<StickerRequest, StickerSourceFailure>) {
        do {
            return try await (index, .success(source.read()))
        } catch {
            return (index, .failure(error))
        }
    }

    /// Reads the items a few at a time; the stickers come back in the order they were chosen.
    private func read(_ sources: [StickerSource]) async -> [StickerRequest] {
        var read: [Int: StickerRequest] = [:]
        var queue = Array(sources.enumerated())[...]
        await withTaskGroup(of: (Int, Result<StickerRequest, StickerSourceFailure>).self) { group in
            for _ in 0 ..< Self.parallel {
                guard let next = queue.popFirst() else { break }
                group.addTask { await Self.read(next.element, at: next.offset) }
            }
            for await (index, result) in group {
                done += 1
                switch result {
                case let .success(sticker):
                    read[index] = sticker
                case let .failure(failure):
                    // A read cut short by Stop is not a failure to tell her about.
                    if !Task.isCancelled {
                        let source = sources[index]
                        failures.append(Failure(id: source.id, name: source.name, reason: failure.message))
                    }
                }
                if !Task.isCancelled, let next = queue.popFirst() {
                    group.addTask { await Self.read(next.element, at: next.offset) }
                }
            }
        }
        return read.sorted { $0.key < $1.key }.map(\.value)
    }
}

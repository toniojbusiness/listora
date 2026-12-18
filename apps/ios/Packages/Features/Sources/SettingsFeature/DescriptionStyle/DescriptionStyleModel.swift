import APIClient
import Foundation
import Observation

/// Settings > Listing layout: the instructions Listora's AI follows when it writes the seller's
/// listings. It starts as Listora's default, which shapes the Depop drafts only; the seller picks
/// another of Listora's layouts or edits the instructions into their own, used on Depop, Poshmark,
/// and Vinted, and saves them on the server. Picking Listora's default and saving goes back to it.
/// Analyses made after a save follow the layout.
@MainActor
@Observable
public final class DescriptionStyleModel {
    public enum Phase: Equatable {
        /// Nothing read yet.
        case loading
        case loaded
        /// The layout could not be read; `message` is safe to show.
        case failed(message: String)
    }

    /// Characters a layout may have (the contract's limit).
    public static let maxLength = 4000

    /// What the screen says over the layouts. It says in its own words only what holds for any
    /// layout of the seller's own: the same layout on Depop, Poshmark, and Vinted. Where each of
    /// Listora's layouts is used is the server's to say, in the layout's own summary ("Used on
    /// Depop only."), so the screen stays true when the server uses one on another shop.
    public static let explained = "How Listora writes your listings: the layout, the tone, the hashtags. "
        + "A layout of your own is used on Depop, Poshmark, and Vinted, so a listing reads the same on "
        + "each of them. Each of Listora's layouts below says where it is used. New drafts follow it; "
        + "items already analyzed keep their copy. Listora always names every flaw, keeps to each shop's "
        + "limits, and adds your measurements under the size and the item's code itself."

    public private(set) var phase: Phase = .loading
    public private(set) var style: DescriptionStyle?
    /// The editor's text, filled from the layout once it is read.
    public var draft = ""
    public private(set) var isSaving = false
    /// Why the last save failed, safe to show; nothing was saved then.
    public private(set) var saveError: String?

    private let service: any DescriptionStyleService

    public init(service: any DescriptionStyleService) {
        self.service = service
    }

    /// Reads the layout and fills the editor with it.
    public func load() async {
        if style == nil {
            phase = .loading
        }
        do {
            let loaded = try await service.style()
            style = loaded
            draft = loaded.depop
            saveError = nil
            phase = .loaded
        } catch {
            // A layout already shown stays; the next load tries again.
            if style == nil {
                phase = .failed(message: error.message)
            }
        }
    }

    /// The layouts Listora offers as a starting point, its default first.
    public var layouts: [DescriptionStyleLayout] {
        style?.layouts ?? []
    }

    /// The layout the editor holds word for word; nil once the text is the seller's own.
    public var chosenLayout: DescriptionStyleLayout? {
        layouts.first { $0.depop == trimmedDraft }
    }

    /// Fills the editor with `layout`'s instructions. Nothing is saved until Save, so the seller
    /// reads them first and can make them theirs.
    public func choose(_ layout: DescriptionStyleLayout) {
        guard !isSaving else { return }
        draft = layout.depop
        saveError = nil
    }

    /// True when the editor differs from what the server has.
    public var hasChanges: Bool {
        guard let style else { return false }
        return trimmedDraft != style.depop
    }

    /// Characters in the editor once trimmed, counted as the server counts them (Unicode scalars,
    /// so an emoji such as ❤️ is two).
    public var length: Int {
        trimmedDraft.unicodeScalars.count
    }

    /// Save is possible: something changed, it is not blank, and it fits.
    public var canSave: Bool {
        hasChanges && !trimmedDraft.isEmpty && length <= Self.maxLength && !isSaving
    }

    /// Saves the editor's text as the account's layout; true once the server has it. The server
    /// reads Listora's default layout, unedited, as going back to the default, so the account
    /// keeps getting the default's updates.
    public func save() async -> Bool {
        guard canSave else { return false }
        isSaving = true
        saveError = nil
        defer { isSaving = false }
        do {
            let saved = try await service.save(depop: trimmedDraft)
            style = saved
            draft = saved.depop
            phase = .loaded
            return true
        } catch {
            saveError = error.message
            return false
        }
    }

    private var trimmedDraft: String {
        draft.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

import APIClient
import Foundation
import Observation

/// The pages the seller is putting together as a client's signed agreement, before Save: photos
/// taken or chosen and PDF files, up to ``AgreementRules/maxPages``. They are held in memory
/// only. Save uploads each page and then makes exactly these pages the agreement in one step, so
/// an agreement kept before stays whole until the new one is, and is replaced by it.
@MainActor
@Observable
public final class AgreementDraftModel: Identifiable {
    /// One page of the draft.
    public struct Page: Identifiable, Equatable, Sendable {
        public let id: UUID
        public let prepared: PreparedAgreementPage
        /// The key of this page's upload, the same on every retry.
        let uploadKey: String
        /// The page as the server stored it, once uploaded.
        var uploaded: AgreementPage?

        public var kind: AgreementPageKind {
            prepared.kind
        }
    }

    nonisolated public let id = UUID()
    public let clientID: String
    /// True when an agreement is kept now, which Save replaces.
    public let replaces: Bool
    public private(set) var pages: [Page] = []
    /// Why the last photo or file was not added, safe to show.
    public private(set) var problem: String?
    public private(set) var isSaving = false
    /// While saving: the page being sent, from 1.
    public private(set) var savingPage: Int?
    /// Why the last save failed, safe to show; the agreement kept before is unchanged then.
    public private(set) var failure: String?

    private let keptPageIDs: [String]
    /// True once Save made these pages the agreement; nothing is taken back after that.
    private var isSaved = false
    private let service: any ClientAgreementService
    private let onSaved: @MainActor ([AgreementPage]) -> Void

    public init(
        clientID: String,
        keptPageIDs: [String],
        service: any ClientAgreementService,
        onSaved: @escaping @MainActor ([AgreementPage]) -> Void,
    ) {
        self.clientID = clientID
        self.keptPageIDs = keptPageIDs
        replaces = !keptPageIDs.isEmpty
        self.service = service
        self.onSaved = onSaved
    }

    /// How many more pages fit.
    public var freeSlots: Int {
        max(0, AgreementRules.maxPages - pages.count)
    }

    /// "2 of 6 pages".
    public var countText: String {
        "\(pages.count) of \(AgreementRules.maxPages) pages"
    }

    public var canSave: Bool {
        !pages.isEmpty && !isSaving
    }

    /// "Sending page 2 of 3", while the pages are sent; "Saving" for the last step.
    public var savingText: String? {
        guard isSaving else { return nil }
        guard let savingPage else { return "Saving" }
        return "Sending page \(savingPage) of \(pages.count)"
    }

    // MARK: Picking

    /// Adds picked photos and files, in order, as far as they fit. One that cannot be a page is
    /// left out and said why; the rest are still added.
    public func add(_ picked: [Data]) {
        problem = nil
        for data in picked {
            guard freeSlots > 0 else {
                problem = Self.fullMessage
                return
            }
            do {
                try append(AgreementPagePreparation.prepare(data))
            } catch {
                problem = error.message
            }
        }
    }

    /// Says why a picked file could not be read at all.
    public func couldNotRead() {
        problem = "That file couldn't be read. Choose it again."
    }

    public func remove(_ id: Page.ID) {
        guard !isSaving else { return }
        pages.removeAll { $0.id == id }
        problem = nil
    }

    private func append(_ prepared: PreparedAgreementPage) {
        pages.append(Page(id: UUID(), prepared: prepared, uploadKey: UUID().uuidString))
        failure = nil
    }

    private static let fullMessage =
        "An agreement holds up to \(AgreementRules.maxPages) pages. Remove one to add another."

    // MARK: Saving

    /// Uploads the pages not sent yet, then makes these pages the agreement; true once the
    /// server has it. A page already sent is not sent again by a retry.
    public func save() async -> Bool {
        guard canSave else { return false }
        isSaving = true
        failure = nil
        defer {
            isSaving = false
            savingPage = nil
        }
        do {
            for index in pages.indices where pages[index].uploaded == nil {
                savingPage = index + 1
                pages[index].uploaded = try await service.uploadAgreementPage(
                    clientID: clientID,
                    file: pages[index].prepared.data,
                    idempotencyKey: pages[index].uploadKey,
                )
            }
            savingPage = nil
        } catch {
            failure = error.message
            return false
        }
        do {
            let saved = try await service.saveAgreement(clientID: clientID, pageIDs: pages.compactMap(\.uploaded?.id))
            isSaved = true
            onSaved(saved)
            return true
        } catch {
            if error.statusCode == 422 {
                // A page sent earlier is no longer on the server (it was left unsaved too long):
                // every page is sent again by the next Save.
                pages = pages.map { Page(id: $0.id, prepared: $0.prepared, uploadKey: UUID().uuidString) }
                failure = "The pages need to be sent again. Tap Save to try once more."
            } else {
                failure = error.message
            }
            return false
        }
    }

    /// The seller left without saving. Pages already sent are taken off the server again: saving
    /// the agreement as it was deletes every other page, and with no agreement kept, removing it
    /// does. Best effort: what this misses, the server deletes on its own.
    public func discard() async {
        guard !isSaved, !isSaving, pages.contains(where: { $0.uploaded != nil }) else { return }
        if keptPageIDs.isEmpty {
            try? await service.removeAgreement(clientID: clientID)
        } else {
            _ = try? await service.saveAgreement(clientID: clientID, pageIDs: keptPageIDs)
        }
    }
}

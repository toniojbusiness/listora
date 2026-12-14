import APIClient
import Foundation
import Observation

/// The signed agreement on a client's page: whether one is kept, how many pages it has, and
/// removing it. Adding or replacing goes through an ``AgreementDraftModel``, and looking at it
/// through an ``AgreementViewerModel``; this model only ever holds the pages' names, never a
/// file.
@MainActor
@Observable
public final class ClientAgreementModel {
    public enum Phase: Equatable {
        case loading
        case loaded
        /// The agreement could not be read; `message` is safe to show.
        case failed(message: String)
    }

    public let clientID: String
    public private(set) var phase: Phase = .loading
    /// The agreement's pages, in order; none when no agreement is kept.
    public private(set) var pages: [AgreementPage] = []
    public private(set) var isRemoving = false
    /// Why the agreement could not be removed, safe to show; it is still kept then.
    public private(set) var removeFailure: String?

    private let service: any ClientAgreementService
    private let isSignedIn: @MainActor () -> Bool
    /// Which read is the current one; an answer to an earlier one is dropped.
    private var loadID = 0

    public init(
        clientID: String,
        service: any ClientAgreementService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
    ) {
        self.clientID = clientID
        self.service = service
        self.isSignedIn = isSignedIn
    }

    /// True once the server said an agreement is kept.
    public var hasAgreement: Bool {
        phase == .loaded && !pages.isEmpty
    }

    /// "3 pages", for the row of a kept agreement.
    public var summary: String {
        AgreementRules.summary(of: pages)
    }

    /// Reads which pages are kept. Signed out, nothing is called.
    public func load() async {
        guard isSignedIn() else { return }
        loadID += 1
        let id = loadID
        if pages.isEmpty {
            phase = .loading
        }
        do {
            let read = try await service.agreement(clientID: clientID)
            guard id == loadID else { return }
            pages = read
            phase = .loaded
        } catch {
            guard id == loadID else { return }
            phase = .failed(message: error.message)
        }
    }

    /// The pages a draft saved are the agreement now.
    public func saved(_ saved: [AgreementPage]) {
        loadID += 1
        pages = saved
        phase = .loaded
        removeFailure = nil
    }

    /// Removes the agreement; true once the server has deleted it.
    public func remove() async -> Bool {
        guard hasAgreement, !isRemoving else { return false }
        isRemoving = true
        removeFailure = nil
        defer { isRemoving = false }
        do {
            try await service.removeAgreement(clientID: clientID)
            saved([])
            return true
        } catch {
            removeFailure = error.message
            return false
        }
    }

    /// A draft to add an agreement, or to replace the one kept.
    public func draft() -> AgreementDraftModel {
        AgreementDraftModel(clientID: clientID, keptPageIDs: pages.map(\.id), service: service) { [weak self] saved in
            self?.saved(saved)
        }
    }

    /// The kept agreement, to look at.
    public func viewer() -> AgreementViewerModel {
        AgreementViewerModel(clientID: clientID, pages: pages, service: service)
    }
}

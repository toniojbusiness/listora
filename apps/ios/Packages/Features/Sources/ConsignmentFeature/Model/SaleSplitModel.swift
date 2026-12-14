import APIClient
import Core
import Foundation
import Observation

/// One sale's split (`getSaleSplit`): each client's item with its fees and shipping taken off
/// first, then the client's share and the seller's. While the fees are an estimate the seller
/// types the payout the marketplace showed, which makes the split final and becomes the sale's
/// own fees. Every amount is the server's.
@MainActor
@Observable
final class SaleSplitModel {
    let saleID: String
    private(set) var split: SaleSplit?
    private(set) var phase: LoadPhase = .loading
    /// Set while the split shown is the copy saved on this device, with no connection.
    private(set) var savedCopy: SavedCopy?
    /// A payout on its way to the server.
    private(set) var isSaving = false
    private let service: any ConsignmentService
    private let timeZone: String
    private let isSignedIn: @MainActor () -> Bool

    init(
        saleID: String,
        service: any ConsignmentService,
        timeZone: String = TimeZone.current.identifier,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
    ) {
        self.saleID = saleID
        self.service = service
        self.timeZone = timeZone
        self.isSignedIn = isSignedIn
    }

    /// The sale has a client's item to split; false until the split is read.
    var hasLines: Bool {
        !(split?.lines.isEmpty ?? true)
    }

    func load() async {
        guard isSignedIn() else {
            split = nil
            phase = .signedOut
            return
        }
        if split == nil {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved { try await service.saleSplit(saleID: saleID, timeZone: timeZone) }
            split = read.value
            savedCopy = SavedCopy(savedAt: read.savedAt)
            phase = .loaded
        } catch {
            phase = .failed(message: error.message)
        }
    }

    /// Types the payout the marketplace showed for the order. Returns why it was refused, in the
    /// server's words, or nil once the split shows it.
    func setPayout(cents: Int64) async -> String? {
        guard !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        do {
            split = try await service.setSitePayout(saleID: saleID, payoutCents: cents, timeZone: timeZone)
            savedCopy = nil
            phase = .loaded
            return nil
        } catch {
            return error.message
        }
    }

    /// Forgets the typed payout: the split is an estimate again.
    func clearPayout() async -> String? {
        guard !isSaving else { return nil }
        isSaving = true
        defer { isSaving = false }
        do {
            try await service.clearSitePayout(saleID: saleID)
        } catch {
            return error.message
        }
        await load()
        return nil
    }
}

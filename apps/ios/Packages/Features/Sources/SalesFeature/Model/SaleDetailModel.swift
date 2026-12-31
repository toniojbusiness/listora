import APIClient
import Core
import DesignSystem
import Foundation
import ListoraAPI
import Observation

/// One sale: its items, fees, payout, profit, and ROI; the delist on every other marketplace,
/// as the server reports it; the steps its status allows; and, after a cancel or return, the
/// question whether to relist, which only the seller answers.
@MainActor
@Observable
final class SaleDetailModel {
    enum Phase: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    let saleID: String
    private(set) var sale: Sale?
    /// How Listora found the sale and what its delists did; absent until read (or if it can't be).
    private(set) var explanation: SaleExplanation?
    private(set) var phase: Phase = .loading
    /// Set while the sale shown is the copy saved on this device, with no connection.
    private(set) var savedCopy: SavedCopy?
    private(set) var isSending = false
    /// The last change's failure to reach the server, safe to show.
    var notice: String?
    /// The order's step being taken now, if any.
    private(set) var takingStep: OrderStep?
    /// What the last step did, with its Undo.
    var toast: Toast?
    /// The relist question being answered: per item, the listings chosen.
    var relistChoices: [String: Set<String>] = [:]

    private let service: any SalesService
    private let timing: SalesTiming

    init(saleID: String, service: any SalesService, timing: SalesTiming = .standard) {
        self.saleID = saleID
        self.service = service
        self.timing = timing
    }

    /// True while a delist of the sale is still running, so the screen keeps reading the server.
    var isWorking: Bool {
        sale?.delistRuns.contains { $0.status == .inProgress } ?? false
    }

    func load() async {
        if sale == nil {
            phase = .loading
        }
        do {
            let read = try await OfflineRead.saved { try await service.sale(id: saleID) }
            sale = read.value
            savedCopy = SavedCopy(savedAt: read.savedAt)
            phase = .loaded
            // Best effort: the sale screen works without it.
            if let explained = try? await OfflineRead.saved({ try await service.explanation(saleID: saleID) }) {
                explanation = explained.value
            }
        } catch {
            if sale == nil {
                phase = .failed(message: error.message)
            }
        }
    }

    /// Reads the sale again while its delists run.
    func followChanges() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: timing.poll)
            guard !Task.isCancelled else { return }
            if isWorking, let latest = try? await service.sale(id: saleID) {
                sale = latest
                savedCopy = nil
            }
        }
    }

    func perform(_ change: SaleChange) async {
        await send { [service, saleID] key throws(APIFailure) in
            try await service.change(saleID: saleID, change, idempotencyKey: key)
        }
    }

    /// Packs the order, says it shipped, or takes either back, with one tap; Undo is offered right
    /// after and stays on the screen.
    func take(_ step: OrderStep) async {
        guard !isSending else { return }
        takingStep = step
        defer { takingStep = nil }
        await perform(.order(step))
        guard notice == nil, let name = sale?.title else { return }
        toast = Toast(step.said(of: name), action: step.undo.map { undo in
            Toast.Action("Undo", identifier: "sale.undo") { [weak self] in
                Task { await self?.take(undo) }
            }
        })
    }

    /// Relists the chosen listings of each item whose question is open; none chosen: don't relist.
    func answerRelist() async {
        guard let sale else { return }
        let choices = Dictionary(uniqueKeysWithValues: sale.pendingRelists.map { item in
            (item.itemId, (relistChoices[item.itemId] ?? []).sorted())
        })
        guard !choices.isEmpty else { return }
        await send { [service, saleID] key throws(APIFailure) in
            try await service.decideRelist(saleID: saleID, choices: choices, idempotencyKey: key)
        }
        relistChoices = [:]
    }

    /// Declines to relist every item whose question is open.
    func declineRelist() async {
        relistChoices = [:]
        await answerRelist()
    }

    func toggle(listingID: String, of itemID: String) {
        var chosen = relistChoices[itemID] ?? []
        if chosen.contains(listingID) {
            chosen.remove(listingID)
        } else {
            chosen.insert(listingID)
        }
        relistChoices[itemID] = chosen
    }

    private func send(_ request: @escaping @Sendable (String) async throws(APIFailure) -> Sale) async {
        guard !isSending else { return }
        isSending = true
        notice = nil
        defer { isSending = false }
        switch await sendOnce(timing: timing, request) {
        case let .success(updated):
            sale = updated
            savedCopy = nil
        case let .failure(error):
            notice = error.message
            await load()
        }
    }
}

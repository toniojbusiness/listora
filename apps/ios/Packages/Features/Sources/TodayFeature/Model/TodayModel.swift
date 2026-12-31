import APIClient
import Core
import DesignSystem
import Foundation
import Observation

/// The Today screen: what needs the seller, most urgent first, and the money summary. Every load
/// asks the server, which computes it fresh, so a card whose work is done is gone the next time
/// the screen appears.
@MainActor
@Observable
final class TodayModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// No session: nothing is asked of the server until the seller signs in.
        case signedOut
        /// The summary could not be loaded; `message` is safe to show.
        case failed(message: String)
    }

    /// One order's step on its way to the server.
    struct RunningStep: Equatable {
        let saleID: String
        let step: OrderStep
    }

    private(set) var phase: Phase = .loading
    /// Set while the day shown is the copy saved on this device, with no connection.
    private(set) var savedCopy: SavedCopy?
    private(set) var cards: [TodayCardContent] = []
    /// The sold orders by where they stand; nil from a server that does not send them, whose
    /// `ship` cards say the same.
    private(set) var orders: TodayOrdersContent?
    /// Listings still for sale after a sale that Listora could not end.
    private(set) var issues: [TodayIssueContent] = []
    /// The step being taken now, if any.
    private(set) var running: RunningStep?
    /// The issue whose listing is being tried again now.
    private(set) var retrying: String?
    /// What the last tap did, with its Undo; or why it did not go through.
    var toast: Toast?
    private(set) var money: MoneySummaryContent?
    /// When the summary shown was computed.
    private(set) var generatedAt: Date?

    private let service: any TodayService
    private let isSignedIn: @MainActor () -> Bool
    private let now: @MainActor () -> Date
    private let timeZone: @MainActor () -> TimeZone
    /// Whether the app can open a client's pickups; a pickup card has no button without it.
    private let opensPickups: @MainActor () -> Bool
    private let resendDelay: Duration
    private var timeZoneChecked = false

    init(
        service: any TodayService,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        now: @escaping @MainActor () -> Date = { Date() },
        timeZone: @escaping @MainActor () -> TimeZone = { .current },
        opensPickups: @escaping @MainActor () -> Bool = { true },
        resendDelay: Duration = .seconds(1),
    ) {
        self.resendDelay = resendDelay
        self.service = service
        self.isSignedIn = isSignedIn
        self.now = now
        self.timeZone = timeZone
        self.opensPickups = opensPickups
    }

    /// True once loaded with nothing to do.
    var isCaughtUp: Bool {
        phase == .loaded && needed == 0
    }

    /// How many things need the seller: orders to pack or ship, issues, and the other cards.
    var needed: Int {
        cards.count + issues.count + (orders?.open ?? 0)
    }

    /// Takes a step of an order with one tap, then reads the day again, so the order moves to its
    /// new section. Undo is offered right after, and stays on the order.
    func take(_ step: OrderStep, saleID: String, name: String) async {
        guard running == nil else { return }
        running = RunningStep(saleID: saleID, step: step)
        defer { running = nil }
        do {
            try await send { [service] key throws(APIFailure) in
                try await service.take(step, saleID: saleID, idempotencyKey: key)
            }
            Haptics.play(.success)
            toast = Toast(step.said(of: name), action: step.undo.map { undo in
                Toast.Action("Undo", identifier: "today.undo") { [weak self] in
                    Task { await self?.take(undo, saleID: saleID, name: name) }
                }
            })
        } catch {
            Haptics.play(.failure)
            toast = Toast("\(name): \(error.message)", tone: .failed)
        }
        await load()
    }

    /// Tries an issue's listing again, then reads the day again.
    func retry(_ issue: TodayIssueContent, operationID: String) async {
        guard retrying == nil else { return }
        retrying = issue.id
        defer { retrying = nil }
        do {
            try await send { [service] key throws(APIFailure) in
                try await service.retry(operationID: operationID, idempotencyKey: key)
            }
        } catch {
            Haptics.play(.failure)
            toast = Toast(error.message, tone: .failed)
        }
        await load()
    }

    /// Sends one tap, again with the same key when its answer was lost, so it counts once.
    private func send(_ request: @Sendable (String) async throws(APIFailure) -> Void) async throws(APIFailure) {
        let key = UUID().uuidString
        for _ in 1 ..< Self.sendAttempts {
            do {
                return try await request(key)
            } catch {
                guard error.statusCode == nil, error.retryable else { throw error }
                try? await Task.sleep(for: resendDelay)
            }
        }
        try await request(key)
    }

    private static let sendAttempts = 3

    /// Loads the summary. Keeps the cards on screen while it loads, and keeps them when a later
    /// load fails, so a dropped connection never blanks the screen.
    func load() async {
        guard isSignedIn() else {
            clear()
            savedCopy = nil
            phase = .signedOut
            return
        }
        if generatedAt == nil {
            phase = .loading
        }
        do {
            let zone = timeZone().identifier
            let read = try await OfflineRead.saved { try await service.today(timeZone: zone) }
            let today = read.value
            savedCopy = SavedCopy(savedAt: read.savedAt)
            let now = now()
            let opensPickups = opensPickups()
            orders = today.orders.map { TodayOrdersContent($0, now: now) }
            issues = today.issues?.map(TodayIssueContent.init) ?? []
            // What the sections above say is not said a second time by a card.
            cards = today.cards
                .filter { card in
                    switch card.kind.value1 {
                    case .ship: today.orders == nil
                    case .delist: today.issues == nil
                    default: true
                    }
                }
                .map { TodayCardContent($0, now: now, opensPickups: opensPickups) }
            money = MoneySummaryContent(today.money)
            generatedAt = today.generatedAt
            phase = .loaded
        } catch {
            if error.isUnauthenticated {
                clear()
                generatedAt = nil
                savedCopy = nil
                phase = .signedOut
            } else if generatedAt == nil {
                phase = .failed(message: error.message)
            }
            return
        }
        // With no connection the check would only fail, and it is made once per launch.
        if savedCopy == nil {
            await reportTimeZone()
        }
    }

    private func clear() {
        cards = []
        orders = nil
        issues = []
        money = nil
    }

    /// The morning summary is sent at the seller's time in the server's copy of their time zone:
    /// once per launch, a zone that differs from this device's (never set, or the seller moved)
    /// is replaced, keeping their choice of on or off and the time. Best effort: the next launch
    /// tries again.
    private func reportTimeZone() async {
        guard !timeZoneChecked else { return }
        timeZoneChecked = true
        let zone = timeZone().identifier
        guard let settings = try? await service.summarySettings(), settings.timeZone != zone else { return }
        _ = try? await service.saveSummarySettings(enabled: settings.enabled, time: settings.time, timeZone: zone)
    }
}

import Foundation
import ListoraAPI

/// One marketplace on the item screen: the item's listing there (if any), its status exactly as
/// the server words it, and what the seller can do now. The app never decides on its own that a
/// change worked: "Active (confirmed by eBay)" appears only when the server says so.
struct MarketplaceRowState: Identifiable, Equatable, Sendable {
    /// How a status is styled; an unknown tone looks neutral.
    enum Tone: Equatable, Sendable {
        case success
        case inProgress
        case checking
        case failed
        case actionNeeded
        case neutral
    }

    /// What the seller can do on this marketplace now.
    enum Action: Equatable, Hashable, Sendable {
        /// Open the List flow (no listing yet, or a draft that was never sent).
        case list
        case changePrice
        /// Edit the live listing's title and description (`revise`).
        case revise
        case end
        case relist
        case check
        /// Retry the failed operation.
        case retry(operationID: String)
        /// Run the waiting operation's next attempt now.
        case tryNow(operationID: String)
        /// Open the task the assisted operation waits on, in the task inbox.
        case openTask(operationID: String)
        /// Open the details of a listing that did not go through, to check what the shop was
        /// given (docs/features/failed-posts.md).
        case checkDetails

        var title: String {
            switch self {
            case .list: "List"
            case .changePrice: "Change price"
            case .revise: "Edit listing"
            case .end: "End listing"
            case .relist: "Relist"
            case .check: "Check the listing"
            case .retry: "Retry"
            case .tryNow: "Try now"
            case .openTask: "Open task"
            case .checkDetails: "Check details"
            }
        }

        /// The UI tests' handle: `marketplace.ebay.action.end`.
        var identifier: String {
            switch self {
            case .list: "list"
            case .changePrice: "changePrice"
            case .revise: "revise"
            case .end: "end"
            case .relist: "relist"
            case .check: "check"
            case .retry: "retry"
            case .tryNow: "tryNow"
            case .openTask: "openTask"
            case .checkDetails: "checkDetails"
            }
        }
    }

    /// The marketplace id (`ebay`).
    let id: String
    let name: String
    let listing: Listing?
    let statusLabel: String
    let statusDetail: String?
    let tone: Tone
    /// "Listora does it for you through eBay" or "You finish each step in the Poshmark app": how
    /// Listora works with this marketplace.
    let modeLabel: String
    /// The listing on the marketplace's own site, to open or share.
    let externalURL: URL?
    /// "Last change: Price changed (confirmed by eBay), Oct 24, 3:05 PM" once a change after the
    /// first publish has settled, or "Since Oct 24, 3:05 PM" for a failure or a step waiting for
    /// the seller, whose status already names it (while a change runs, the status says it all).
    let lastChange: String?
    /// The listing's own price ("$39.00"), which can differ from the item's list price.
    let priceLabel: String?
    /// "Next refresh Thu, 9:00 AM · Last refreshed Oct 27" for a live listing Listora refreshes.
    let refreshLine: String?
    let actions: [Action]

    /// `isReturned`: the item went back to its client, so it is not listed here, or listed again
    /// (the server refuses both, docs/features/pickups.md); a listing still up can be ended.
    init(
        marketplace: KnownMarketplace,
        listing: Listing?,
        connection: Connection?,
        isReturned: Bool = false,
        now: Date = Date(),
    ) {
        id = marketplace.rawValue
        name = Formatting.marketplaceName(marketplace.rawValue)
        self.listing = listing
        modeLabel = switch (listing?.mode ?? connection?.mode)?.value1 {
        case .api: "Listora does it for you through \(name)"
        case .automation: "Listora does it for you in your linked \(name) account"
        case .assisted, nil: "You finish each step in the \(name) app"
        }
        externalURL = listing?.externalUrl.flatMap { URL(string: $0) }
        lastChange = listing?.latestOperation.flatMap { operation in
            let when = Formatting.timestamp(operation.completedAt ?? operation.updatedAt)
            switch operation.status.value1 {
            case .succeeded:
                // The status already says the listing went live.
                return operation.kind.value1 == .create ? nil
                    : "Last change: \(operation.statusDisplay.label), \(when)"
            case .failed, .needsUserAction:
                return "Since \(when)"
            default:
                return nil
            }
        }
        priceLabel = listing?.variant.map { Formatting.money($0.price) }
        refreshLine = RefreshWords.line(listing?.refresh, now: now)
        let waiting = Self.waitingAttempt(of: listing, now: now)
        if let listing {
            statusLabel = listing.statusDisplay.label
            statusDetail = listing.statusDisplay.detail
            tone = Self.tone(of: listing.statusDisplay.tone)
            let allowed = Self.actions(of: listing, waiting: waiting?.operation)
            actions = isReturned ? allowed.filter { $0 != .list && $0 != .relist } : allowed
        } else if isReturned {
            statusLabel = "Not listed"
            tone = .neutral
            actions = []
            statusDetail = Formatting.returnedReason
        } else {
            statusLabel = "Not listed"
            tone = .neutral
            let canList = Self.canList(marketplace: marketplace, connection: connection)
            actions = canList ? [.list] : []
            // Without a usable connection (only eBay needs one) the card says how to list here.
            statusDetail = canList ? nil : connection == nil
                ? "Connect your \(name) account in Settings > Marketplaces to list it here."
                : "Reconnect \(name) in Settings > Marketplaces to list it here."
        }
    }

    /// The listing's newest operation is still running or waiting: its status keeps changing.
    var isWorking: Bool {
        guard let status = listing?.latestOperation?.status.value1 else { return false }
        switch status {
        case .queued, .running, .retrying, .verifying: return true
        case .succeeded, .failed, .needsUserAction, .canceled: return false
        }
    }

    /// The operation whose history the row shows first.
    var latestOperation: Operation? {
        listing?.latestOperation
    }

    /// Whether the item can be listed on the marketplace from here: Listora does it under a
    /// usable API or browser automation connection; otherwise every marketplace but eBay (which
    /// Listora lists only through its API or a linked eBay session) is listed assisted, through a
    /// task the user finishes in its app.
    static func canList(marketplace: KnownMarketplace, connection: Connection?) -> Bool {
        if isListoraDone(connection: connection) {
            return true
        }
        return isAssisted(marketplace: marketplace, connection: connection)
    }

    /// Whether a new listing on the marketplace is assisted: Listora can't do it itself (no
    /// usable API or automation connection; an automation session that stopped working falls
    /// back to assisted), and it is not eBay.
    static func isAssisted(marketplace: KnownMarketplace, connection: Connection?) -> Bool {
        !isListoraDone(connection: connection) && marketplace != .ebay
    }

    /// A usable connection through which Listora acts and reads the result back itself.
    private static func isListoraDone(connection: Connection?) -> Bool {
        guard let connection else { return false }
        switch connection.mode.value1 {
        case .api, .automation:
            break
        case .assisted, nil:
            return false
        }
        switch connection.status.value1 {
        case .connected, .degraded: return true
        default: return false
        }
    }

    /// The listing's newest operation while it waits for a later attempt (a retry after a
    /// failure, or a check between read-backs), with when that attempt is due.
    private static func waitingAttempt(of listing: Listing?, now: Date) -> (operation: Operation, due: Date)? {
        guard let operation = listing?.latestOperation, let due = operation.nextAttemptAt, due > now else { return nil }
        switch operation.status.value1 {
        case .retrying, .verifying: return (operation, due)
        default: return nil
        }
    }

    /// The server's actions, in the order the row shows them, plus Try now for a change waiting
    /// to try again, Retry for a failed change, and Open task for a step waiting on the user.
    private static func actions(of listing: Listing, waiting: Operation?) -> [Action] {
        var actions = changes(of: listing, waiting: waiting)
        // A listing or a put back for sale that failed has details to check, right after what
        // sends it again: its Retry, or the List or Relist of one Listora's own check refused.
        if didNotGoThrough(listing) {
            actions.insert(.checkDetails, at: min(1, actions.count))
        }
        return actions
    }

    private static func changes(of listing: Listing, waiting: Operation?) -> [Action] {
        var actions: [Action] = []
        if let waiting {
            actions.append(.tryNow(operationID: waiting.id))
        }
        if let operation = listing.latestOperation, operation.status.value1 == .needsUserAction {
            actions.append(.openTask(operationID: operation.id))
        }
        if let operation = listing.latestOperation, operation.status.value1 == .failed,
           operation.error?.retryable ?? true
        {
            actions.append(.retry(operationID: operation.id))
        }
        let available = Set(listing.availableActions.compactMap { availability -> Components.Schemas
                .KnownListingAction? in
            guard availability.mode.value1 != nil else { return nil }
            return availability.action.value1
        })
        if available.contains(.publish) {
            actions.append(.list)
        }
        if available.contains(.changePrice) {
            actions.append(.changePrice)
        }
        if available.contains(.revise) {
            actions.append(.revise)
        }
        if available.contains(.relist) {
            actions.append(.relist)
        }
        if available.contains(.end) {
            actions.append(.end)
        }
        if available.contains(.verify) {
            actions.append(.check)
        }
        return actions
    }

    /// Whether the listing's newest change is a listing or a put back for sale that failed.
    private static func didNotGoThrough(_ listing: Listing) -> Bool {
        guard let operation = listing.latestOperation, operation.status.value1 == .failed else { return false }
        return operation.kind.value1 == .create || operation.kind.value1 == .relist
    }

    private static func tone(of tone: Components.Schemas.StatusTone) -> Tone {
        switch tone.value1 {
        case .success: .success
        case .inProgress: .inProgress
        case .checking: .checking
        case .failed: .failed
        case .actionNeeded: .actionNeeded
        case .neutral, nil: .neutral
        }
    }
}

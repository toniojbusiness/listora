import APIClient
import Core
import Foundation
import SwiftUI

/// What the Money row of Settings > Business says under its title, read from this month's payday.
public struct MoneySummary: Equatable, Sendable {
    public let text: String
    /// True while a sale still needs the payout its site showed before a statement can be paid.
    public let needsAttention: Bool
}

/// Everything the consignment money screens need, built once at launch by `AppDependencies`: the
/// Money screen of Settings > Business, the `money` section of a client's page, and the split
/// shown on a sale's screen.
@MainActor
public final class ConsignmentEnvironment {
    let service: any ConsignmentService
    let calendar: Calendar
    let now: @MainActor () -> Date
    /// Whether a session exists; signed out, no screen calls the API.
    let isSignedIn: @MainActor () -> Bool
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// A sale's own screen (the Sales feature's), which a statement's line opens.
    public var saleScreen: (@MainActor (_ saleID: String) -> AnyView)?
    /// This month's money, for the Settings row and the "Everyone" page: never stepped to another
    /// month, unlike the Money screen's own model.
    let overview: MoneyModel

    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        onSignIn: @escaping @MainActor () -> Void = {},
    ) {
        self.init(
            service: APIConsignmentService(client: apiClient.client),
            isSignedIn: { accessTokens.grant != nil },
            onSignIn: onSignIn,
        )
    }

    init(
        service: any ConsignmentService,
        calendar: Calendar = .autoupdatingCurrent,
        now: @escaping @MainActor () -> Date = { Date() },
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        onSignIn: @escaping @MainActor () -> Void = {},
    ) {
        self.service = service
        self.calendar = calendar
        self.now = now
        self.isSignedIn = isSignedIn
        self.onSignIn = onSignIn
        overview = MoneyModel(service: service, calendar: calendar, now: now, isSignedIn: isSignedIn)
    }

    /// Settings > Business > Money: the month's take-home, payday, and supplies.
    public func moneyScreen() -> some View {
        MoneyView(environment: self)
    }

    /// The `money` section of a client's page: a client's statements and what they are owed, or
    /// for "Everyone" this month's payday in short. Nil for the seller's own and unsorted items,
    /// which have no split.
    public func clientSection(for scope: ClientScope) -> AnyView? {
        switch scope {
        case let .client(client): AnyView(ClientMoneySection(environment: self, client: client))
        case .everyone: AnyView(EveryoneMoneySection(environment: self))
        case .own, .unsorted: nil
        }
    }

    /// The split of a sale's client items, for the sale's screen; it draws nothing for a sale
    /// with no client's item. `revision` is anything that changes when the sale does (its status,
    /// its last change), so the split is read again; `expectsSplit` says the sale's screen knows
    /// of a client's item in it, so the split's place is held while it is read and a failed read
    /// is said; `onChanged` runs after the seller typed or cleared the site's payout, which
    /// changes the sale's own fees.
    public func saleSplitSection(
        saleID: String,
        revision: some Hashable & Sendable,
        expectsSplit: Bool,
        onChanged: @escaping @MainActor () -> Void,
    ) -> some View {
        SaleSplitSection(
            model: SaleSplitModel(
                saleID: saleID,
                service: service,
                timeZone: calendar.timeZone.identifier,
                isSignedIn: isSignedIn,
            ),
            revision: AnyHashable(revision),
            expectsSplit: expectsSplit,
            onChanged: onChanged,
        )
        // A new sale is a new section, with its own model.
        .id(saleID)
    }

    /// The Settings row's line; nil until this month's payday is read, or when it has nothing
    /// to say (no client yet, nothing owed or paid).
    public var summary: MoneySummary? {
        guard overview.isCurrent, let payday = overview.payday, !payday.clients.isEmpty else { return nil }
        let month = overview.month.name
        if payday.estimatedCount > 0 {
            let count = payday.estimatedCount
            return MoneySummary(
                text: count == 1
                    ? "1 sold item needs the payout its site showed"
                    : "\(count) sold items need the payout their site showed",
                needsAttention: true,
            )
        }
        if payday.owedTotal.amountCents > 0 {
            let owed = ConsignmentFormatting.money(payday.owedTotal)
            return MoneySummary(text: "\(owed) owed to clients for \(month)", needsAttention: false)
        }
        if payday.paidTotal.amountCents > 0 {
            let paid = ConsignmentFormatting.money(payday.paidTotal)
            return MoneySummary(text: "\(paid) paid to clients for \(month)", needsAttention: false)
        }
        return nil
    }

    /// Reads this month's money again: when the app opens or comes back, and after a change.
    public func refresh() async {
        await overview.load()
    }

    /// Forgets what was read, so the next person to sign in sees none of it.
    public func signedOut() {
        overview.forget()
    }

    func makeMoneyModel() -> MoneyModel {
        MoneyModel(service: service, calendar: calendar, now: now, isSignedIn: isSignedIn)
    }

    func makeStatementModel(clientID: String, month: String) -> StatementModel {
        StatementModel(
            clientID: clientID,
            month: month,
            service: service,
            calendar: calendar,
            now: now,
            isSignedIn: isSignedIn,
        )
    }

    func makeStatementsModel(clientID: String) -> ClientStatementsModel {
        ClientStatementsModel(
            clientID: clientID,
            service: service,
            timeZone: calendar.timeZone.identifier,
            isSignedIn: isSignedIn,
        )
    }
}

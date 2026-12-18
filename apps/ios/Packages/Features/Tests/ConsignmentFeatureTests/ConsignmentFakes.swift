import APIClient
import Foundation
import ListoraAPI
@testable import ConsignmentFeature

typealias Schemas = Components.Schemas

func usd(_ cents: Int64) -> Schemas.Money {
    .init(amountCents: cents, currency: .usd)
}

/// New York, so the tests do not depend on the machine's settings.
let newYork = TimeZone(identifier: "America/New_York") ?? .gmt

let newYorkCalendar: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = newYork
    return calendar
}()

/// Noon in New York on a day.
func day(_ year: Int, _ month: Int, _ day: Int) -> Date {
    newYorkCalendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) ?? Date()
}

/// An invented client.
let jane = Schemas.ItemClient(
    id: "client-jane",
    number: 1,
    name: "Jane Roe",
    codeLetters: "JR",
    color: .init(value1: .coral),
)

/// One line of a split: a $100.00 sale with $10.00 of fees, shared 40/60, unless told otherwise.
func line(
    kind: Schemas.KnownConsignmentLineKind = .sale,
    saleID: String? = "sale-1",
    title: String? = "Invented wool coat",
    code: String? = "JR001",
    occurredOn: String = "2026-11-20",
    price: Int64 = 10000,
    net: Int64 = 9000,
    clientShare: Int64 = 3600,
    basis: Schemas.KnownConsignmentLineBasis = .marketplace,
    paidWith: Schemas.ConsignmentLinePayout? = nil,
) -> Schemas.ConsignmentLine {
    .init(
        kind: .init(value1: kind),
        clientId: jane.id,
        saleId: saleID,
        itemId: "item-1",
        occurredOn: occurredOn,
        marketplace: .init(value1: .poshmark),
        clientCode: code,
        title: title,
        salePrice: usd(price),
        shippingCharged: usd(0),
        fees: usd(price - net),
        shipping: usd(0),
        net: usd(net),
        clientShareBasisPoints: 4000,
        clientShare: usd(clientShare),
        sellerShare: usd(net - clientShare),
        basis: .init(value1: basis),
        paidWith: paidWith,
    )
}

func totals(of lines: [Schemas.ConsignmentLine]) -> Schemas.StatementTotals {
    let price = lines.reduce(0) { $0 + $1.salePrice.amountCents }
    let net = lines.reduce(0) { $0 + $1.net.amountCents }
    let client = lines.reduce(0) { $0 + $1.clientShare.amountCents }
    return .init(
        lineCount: Int32(lines.count),
        estimatedCount: Int32(lines.count(where: { $0.basis.value1 == .estimated })),
        salePrice: usd(price),
        deductions: usd(price - net),
        net: usd(net),
        clientTotal: usd(client),
        sellerTotal: usd(net - client),
        carriedClientTotal: usd(0),
    )
}

/// A client's statement for November 2026 with these lines: open, with the blocker the lines
/// give it, or paid with `payout`.
func makeStatement(
    lines: [Schemas.ConsignmentLine],
    month: String = "2026-11",
    payout: Schemas.StatementPayout? = nil,
) -> Schemas.ClientStatement {
    let totals = totals(of: lines)
    var blocker: Schemas.KnownStatementPayBlocker?
    if payout == nil {
        if lines.isEmpty {
            blocker = .noLines
        } else if totals.estimatedCount > 0 {
            blocker = .estimatedLines
        } else if totals.clientTotal.amountCents <= 0 {
            blocker = .nothingOwed
        }
    }
    return .init(
        client: jane,
        month: month,
        status: .init(value1: payout == nil ? .open : .paid),
        totals: totals,
        lines: lines,
        payBlocker: blocker.map { .init(value1: $0) },
        payBlockerMessage: blocker.map { "Can't pay yet: \($0.rawValue)." },
        payout: payout,
    )
}

func summary(of statement: Schemas.ClientStatement) -> Schemas.ClientStatementSummary {
    .init(
        clientId: statement.client.id,
        month: statement.month,
        status: statement.status,
        totals: statement.totals,
        payBlocker: statement.payBlocker,
        payBlockerMessage: statement.payBlockerMessage,
        settledByMonth: statement.settledByMonth,
        payout: statement.payout,
    )
}

func refusal(_ code: Schemas.KnownErrorCode, _ message: String, status: Int = 409) -> APIFailure {
    APIFailure(statusCode: status, code: code.rawValue, message: message, retryable: false)
}

/// A scripted ``ConsignmentService``: it answers from what a test set, records each call, and
/// fails the next call of a kind with the failure queued for it.
final class FakeConsignmentService: ConsignmentService, @unchecked Sendable {
    enum Call: Hashable {
        case saleSplit(String, timeZone: String)
        case setSitePayout(String, cents: Int64)
        case clearSitePayout(String)
        case statements(String)
        case statement(String, month: String, timeZone: String)
        case pay(String, month: String, StatementPaymentRequest, key: String)
        case undo(String, month: String)
        case correctPayout(String, month: String, paidOn: String?, note: String?)
        case payday(String, timeZone: String)
        case takeHome(String, timeZone: String)
        case supplies(String)
        case addSupply(SupplyPurchase, category: String, key: String)
        case changeSupply(String, SupplyPurchase, category: String)
        case deleteSupply(String)
    }

    private let lock = NSLock()
    private var _calls: [Call] = []
    private var _failures: [String: [APIFailure]] = [:]
    private var _split: SaleSplit
    private var _statement: ClientStatement
    private var _supplies: [Expense] = []

    init(
        split: SaleSplit = .init(saleId: "sale-1", lines: [line()], sitePayoutNeeded: false, sitePayoutAllowed: false),
        statement: ClientStatement = makeStatement(lines: [line()]),
    ) {
        _split = split
        _statement = statement
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    var calls: [Call] {
        locked { _calls }
    }

    var split: SaleSplit {
        get { locked { _split } }
        set { locked { _split = newValue } }
    }

    var currentStatement: ClientStatement {
        get { locked { _statement } }
        set { locked { _statement = newValue } }
    }

    /// Fails the next call named `operation` (a ``Call`` case's name) with `failure`.
    func fail(_ operation: String, with failure: APIFailure) {
        locked { _failures[operation, default: []].append(failure) }
    }

    private func record(_ call: Call, as operation: String) throws(APIFailure) {
        let failure: APIFailure? = locked {
            _calls.append(call)
            guard var queued = _failures[operation], !queued.isEmpty else { return nil }
            let next = queued.removeFirst()
            _failures[operation] = queued
            return next
        }
        if let failure {
            throw failure
        }
    }

    func saleSplit(saleID: String, timeZone: String) async throws(APIFailure) -> SaleSplit {
        try record(.saleSplit(saleID, timeZone: timeZone), as: "saleSplit")
        return split
    }

    func setSitePayout(saleID: String, payoutCents: Int64, timeZone _: String) async throws(APIFailure) -> SaleSplit {
        try record(.setSitePayout(saleID, cents: payoutCents), as: "setSitePayout")
        // The typed payout is what is shared, 40% to the client, and the lines are final.
        let entered = line(net: payoutCents, clientShare: payoutCents * 4 / 10, basis: .entered)
        let typed = SaleSplit(
            saleId: saleID,
            lines: [entered],
            sitePayout: usd(payoutCents),
            sitePayoutNeeded: false,
            sitePayoutAllowed: true,
        )
        split = typed
        currentStatement = makeStatement(lines: [entered], month: currentStatement.month)
        return typed
    }

    func clearSitePayout(saleID: String) async throws(APIFailure) {
        try record(.clearSitePayout(saleID), as: "clearSitePayout")
        split = SaleSplit(
            saleId: saleID,
            lines: [line(basis: .estimated)],
            sitePayoutNeeded: true,
            sitePayoutAllowed: true,
        )
    }

    func statements(clientID: String, timeZone _: String) async throws(APIFailure) -> [StatementSummary] {
        try record(.statements(clientID), as: "statements")
        return [summary(of: currentStatement)]
    }

    func statement(clientID: String, month: String, timeZone: String) async throws(APIFailure) -> ClientStatement {
        try record(.statement(clientID, month: month, timeZone: timeZone), as: "statement")
        return currentStatement
    }

    func payStatement(
        clientID: String,
        month: String,
        payment: StatementPaymentRequest,
        idempotencyKey: String,
    ) async throws(APIFailure) -> ClientStatement {
        try record(.pay(clientID, month: month, payment, key: idempotencyKey), as: "pay")
        let paid = makeStatement(
            lines: currentStatement.lines,
            month: month,
            payout: .init(
                paidOn: payment.paidOn,
                amount: payment.expectedTotal,
                method: .init(label: "Venmo", handle: "@invented"),
                note: payment.note,
                markedAt: Date(timeIntervalSince1970: 0),
            ),
        )
        currentStatement = paid
        return paid
    }

    func correctPayout(
        clientID: String,
        month: String,
        paidOn: String?,
        note: String?,
        timeZone _: String,
    ) async throws(APIFailure) -> ClientStatement {
        try record(.correctPayout(clientID, month: month, paidOn: paidOn, note: note), as: "correctPayout")
        var statement = currentStatement
        if var payout = statement.payout {
            payout.paidOn = paidOn ?? payout.paidOn
            payout.note = note.map { $0.isEmpty ? nil : $0 } ?? payout.note
            statement.payout = payout
        }
        currentStatement = statement
        return statement
    }

    func undoPayout(clientID: String, month: String) async throws(APIFailure) {
        try record(.undo(clientID, month: month), as: "undo")
        currentStatement = makeStatement(lines: currentStatement.lines, month: month)
    }

    func payday(month: String, timeZone: String) async throws(APIFailure) -> Payday {
        try record(.payday(month, timeZone: timeZone), as: "payday")
        let statement = currentStatement
        let owed = statement.payout == nil ? max(0, statement.totals.clientTotal.amountCents) : 0
        return .init(
            month: month,
            clients: [.init(
                client: jane,
                payoutMethod: .init(label: "Venmo", handle: "@invented"),
                statement: summary(of: statement),
            )],
            owedTotal: usd(owed),
            paidTotal: usd(statement.payout?.amount.amountCents ?? 0),
            estimatedCount: statement.payout == nil ? statement.totals.estimatedCount : 0,
        )
    }

    func takeHome(month: String, timeZone: String) async throws(APIFailure) -> TakeHome {
        try record(.takeHome(month, timeZone: timeZone), as: "takeHome")
        let spent = locked { _supplies.reduce(0) { $0 + ($1.amount?.amountCents ?? 0) } }
        return .init(
            month: month,
            clientItemsSold: 1,
            sellerShare: usd(5400),
            clientShare: usd(3600),
            ownItemsSold: 0,
            ownProfit: usd(0),
            supplies: usd(spent),
            takeHome: usd(5400 - spent),
            estimated: false,
        )
    }

    func supplies(month: String) async throws(APIFailure) -> SuppliesLog {
        try record(.supplies(month), as: "supplies")
        let entries = locked { _supplies }
        return .init(
            month: month,
            category: "Supplies",
            entries: entries,
            total: usd(entries.reduce(0) { $0 + ($1.amount?.amountCents ?? 0) }),
            restockDays: Int32(Set(entries.map(\.incurredOn)).count),
            lastRestockedOn: entries.last?.incurredOn,
        )
    }

    func addSupply(
        _ purchase: SupplyPurchase,
        category: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> Expense {
        try record(.addSupply(purchase, category: category, key: idempotencyKey), as: "addSupply")
        let expense = Expense(
            id: "expense-\(locked { _supplies.count + 1 })",
            incurredOn: purchase.day,
            category: category,
            description: purchase.description,
            amount: usd(purchase.amountCents),
            createdAt: Date(timeIntervalSince1970: 0),
        )
        locked { _supplies.append(expense) }
        return expense
    }

    func changeSupply(id: String, to purchase: SupplyPurchase, category: String) async throws(APIFailure) -> Expense {
        try record(.changeSupply(id, purchase, category: category), as: "changeSupply")
        let expense = Expense(
            id: id,
            incurredOn: purchase.day,
            category: category,
            description: purchase.description,
            amount: usd(purchase.amountCents),
            createdAt: Date(timeIntervalSince1970: 0),
        )
        locked { _supplies = _supplies.map { $0.id == id ? expense : $0 } }
        return expense
    }

    func deleteSupply(id: String) async throws(APIFailure) {
        try record(.deleteSupply(id), as: "deleteSupply")
        locked { _supplies.removeAll { $0.id == id } }
    }
}

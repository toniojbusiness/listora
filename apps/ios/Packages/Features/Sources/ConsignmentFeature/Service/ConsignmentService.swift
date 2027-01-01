import APIClient
import Foundation
import ListoraAPI

typealias Money = Components.Schemas.Money
typealias SaleSplit = Components.Schemas.SaleSplit
typealias ConsignmentLine = Components.Schemas.ConsignmentLine
typealias ClientStatement = Components.Schemas.ClientStatement
typealias StatementSummary = Components.Schemas.ClientStatementSummary
typealias StatementTotals = Components.Schemas.StatementTotals
typealias StatementPayout = Components.Schemas.StatementPayout
typealias Payday = Components.Schemas.Payday
typealias PaydayClient = Components.Schemas.PaydayClient
typealias TakeHome = Components.Schemas.TakeHome
typealias SuppliesLog = Components.Schemas.SuppliesLog
typealias Expense = Components.Schemas.Expense
typealias ItemClient = Components.Schemas.ItemClient

/// Marking a statement paid: the day the seller paid the client, the total the seller saw (the
/// server refuses when the statement changed since, so the amount paid is the amount shown), and
/// an optional note.
struct StatementPaymentRequest: Hashable, Sendable {
    var paidOn: String
    var timeZone: String
    var expectedTotal: Money
    var note: String?
}

/// A supplies purchase to record: its day (`YYYY-MM-DD`), what was bought, and what it cost.
struct SupplyPurchase: Hashable, Sendable {
    var day: String
    var description: String?
    var amountCents: Int64
}

/// Consignment money's calls (docs/features/consignment.md), returning the contract's bodies and
/// throwing ``APIFailure`` for every other answer. Every amount and sentence is the server's; the
/// app computes none. A protocol so the models' tests run against a fake.
protocol ConsignmentService: Sendable {
    func saleSplit(saleID: String, timeZone: String) async throws(APIFailure) -> SaleSplit
    func setSitePayout(saleID: String, payoutCents: Int64, timeZone: String) async throws(APIFailure) -> SaleSplit
    func clearSitePayout(saleID: String) async throws(APIFailure)
    func statements(clientID: String, timeZone: String) async throws(APIFailure) -> [StatementSummary]
    func statement(clientID: String, month: String, timeZone: String) async throws(APIFailure) -> ClientStatement
    func payStatement(
        clientID: String,
        month: String,
        payment: StatementPaymentRequest,
        idempotencyKey: String,
    ) async throws(APIFailure) -> ClientStatement
    /// Corrects a paid statement's day, its note, or both (`correctClientStatementPayout`); what
    /// is nil stays as it is, and an empty note removes the note. The amount cannot change.
    func correctPayout(
        clientID: String,
        month: String,
        paidOn: String?,
        note: String?,
        timeZone: String,
    ) async throws(APIFailure) -> ClientStatement
    func undoPayout(clientID: String, month: String) async throws(APIFailure)
    func payday(month: String, timeZone: String) async throws(APIFailure) -> Payday
    func takeHome(month: String, timeZone: String) async throws(APIFailure) -> TakeHome
    func supplies(month: String) async throws(APIFailure) -> SuppliesLog
    /// Records a purchase under the log's category (`SuppliesLog.category`).
    func addSupply(
        _ purchase: SupplyPurchase,
        category: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> Expense
    /// Replaces a purchase's day, what was bought, and what it cost (`replaceExpense`), under
    /// the log's category.
    func changeSupply(id: String, to purchase: SupplyPurchase, category: String) async throws(APIFailure) -> Expense
    func deleteSupply(id: String) async throws(APIFailure)
}

/// ``ConsignmentService`` over the generated client.
struct APIConsignmentService: ConsignmentService {
    let client: Client

    func saleSplit(saleID: String, timeZone: String) async throws(APIFailure) -> SaleSplit {
        let output: Operations.GetSaleSplit.Output
        do {
            output = try await client.getSaleSplit(path: .init(saleId: saleID), query: .init(timeZone: timeZone))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func setSitePayout(saleID: String, payoutCents: Int64, timeZone: String) async throws(APIFailure) -> SaleSplit {
        let output: Operations.SetSaleSitePayout.Output
        do {
            output = try await client.setSaleSitePayout(
                path: .init(saleId: saleID),
                query: .init(timeZone: timeZone),
                body: .json(.init(payout: .init(amountCents: payoutCents, currency: .usd))),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func clearSitePayout(saleID: String) async throws(APIFailure) {
        let output: Operations.ClearSaleSitePayout.Output
        do {
            output = try await client.clearSaleSitePayout(path: .init(saleId: saleID))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case .noContent: return
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func statements(clientID: String, timeZone: String) async throws(APIFailure) -> [StatementSummary] {
        let output: Operations.ListClientStatements.Output
        do {
            output = try await client.listClientStatements(
                path: .init(clientId: clientID),
                query: .init(timeZone: timeZone),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json.data }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func statement(clientID: String, month: String, timeZone: String) async throws(APIFailure) -> ClientStatement {
        let output: Operations.GetClientStatement.Output
        do {
            output = try await client.getClientStatement(
                path: .init(clientId: clientID, month: month),
                query: .init(timeZone: timeZone),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func payStatement(
        clientID: String,
        month: String,
        payment: StatementPaymentRequest,
        idempotencyKey: String,
    ) async throws(APIFailure) -> ClientStatement {
        let output: Operations.PayClientStatement.Output
        do {
            output = try await client.payClientStatement(
                path: .init(clientId: clientID, month: month),
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(
                    paidOn: payment.paidOn,
                    timeZone: payment.timeZone,
                    expectedTotal: payment.expectedTotal,
                    note: payment.note,
                )),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .created(response): return try decoded { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func correctPayout(
        clientID: String,
        month: String,
        paidOn: String?,
        note: String?,
        timeZone: String,
    ) async throws(APIFailure) -> ClientStatement {
        let output: Operations.CorrectClientStatementPayout.Output
        do {
            output = try await client.correctClientStatementPayout(
                path: .init(clientId: clientID, month: month),
                body: .json(.init(paidOn: paidOn, note: note, timeZone: timeZone)),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func undoPayout(clientID: String, month: String) async throws(APIFailure) {
        let output: Operations.UndoClientStatementPayout.Output
        do {
            output = try await client.undoClientStatementPayout(path: .init(clientId: clientID, month: month))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case .noContent: return
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func payday(month: String, timeZone: String) async throws(APIFailure) -> Payday {
        let output: Operations.GetPayday.Output
        do {
            output = try await client.getPayday(query: .init(month: month, timeZone: timeZone))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func takeHome(month: String, timeZone: String) async throws(APIFailure) -> TakeHome {
        let output: Operations.GetTakeHome.Output
        do {
            output = try await client.getTakeHome(query: .init(month: month, timeZone: timeZone))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func supplies(month: String) async throws(APIFailure) -> SuppliesLog {
        let output: Operations.GetSuppliesLog.Output
        do {
            output = try await client.getSuppliesLog(query: .init(month: month))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func addSupply(
        _ purchase: SupplyPurchase,
        category: String,
        idempotencyKey: String,
    ) async throws(APIFailure) -> Expense {
        let output: Operations.CreateExpense.Output
        do {
            output = try await client.createExpense(
                headers: .init(idempotencyKey: idempotencyKey),
                body: .json(.init(
                    incurredOn: purchase.day,
                    category: category,
                    description: purchase.description,
                    amount: .init(amountCents: purchase.amountCents, currency: .usd),
                )),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .created(response): return try decoded { try response.body.json }
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func changeSupply(id: String, to purchase: SupplyPurchase, category: String) async throws(APIFailure) -> Expense {
        let output: Operations.ReplaceExpense.Output
        do {
            output = try await client.replaceExpense(
                path: .init(expenseId: id),
                body: .json(.init(
                    incurredOn: purchase.day,
                    category: category,
                    description: purchase.description,
                    amount: .init(amountCents: purchase.amountCents, currency: .usd),
                )),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response): return try decoded { try response.body.json }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func deleteSupply(id: String) async throws(APIFailure) {
        let output: Operations.DeleteExpense.Output
        do {
            output = try await client.deleteExpense(path: .init(expenseId: id))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        // Already gone is what the seller asked for.
        case .noContent, .notFound: return
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }
}

/// A response's body, or the ``APIFailure`` of one that did not decode.
private func decoded<Body>(_ body: () throws -> Body) throws(APIFailure) -> Body {
    do {
        return try body()
    } catch {
        throw APIFailure(error)
    }
}

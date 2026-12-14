import APIClient
import Foundation
import Observation

/// One client's statements (`listClientStatements`), the newest month first: the open ones, from
/// the first month with an unpaid line through this month, and every one marked paid.
@MainActor
@Observable
final class ClientStatementsModel {
    let clientID: String
    private(set) var statements: [StatementSummary]?
    private(set) var phase: LoadPhase = .loading
    private let service: any ConsignmentService
    private let timeZone: String
    private let isSignedIn: @MainActor () -> Bool

    init(
        clientID: String,
        service: any ConsignmentService,
        timeZone: String = TimeZone.current.identifier,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
    ) {
        self.clientID = clientID
        self.service = service
        self.timeZone = timeZone
        self.isSignedIn = isSignedIn
    }

    /// What the client is owed across the open statements. The newest open statement carries
    /// everything unpaid before it, so it alone is the amount; nil when none is open.
    var owed: Money? {
        statements?.first(where: \.status.isOpen)?.totals.clientTotal
    }

    func load() async {
        guard isSignedIn() else {
            statements = nil
            phase = .signedOut
            return
        }
        if statements == nil {
            phase = .loading
        }
        do {
            statements = try await service.statements(clientID: clientID, timeZone: timeZone)
            phase = .loaded
        } catch {
            phase = .failed(message: error.message)
        }
    }
}

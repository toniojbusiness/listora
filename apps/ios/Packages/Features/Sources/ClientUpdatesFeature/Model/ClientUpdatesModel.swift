import APIClient
import Foundation
import Observation

/// Every client's update in short, the ones due first: the Client updates screen's list, the
/// "Everyone" page's section, and the line under Settings > Business > Client updates. Read
/// when the app opens and after an update is sent; forgotten at sign-out.
@MainActor
@Observable
public final class ClientUpdatesModel {
    public private(set) var list: ClientUpdatesList?
    public private(set) var phase: UpdateLoadPhase = .loading
    private let service: any ClientUpdatesService
    private let timeZone: @MainActor () -> String
    private let isSignedIn: @MainActor () -> Bool
    /// Which read is the current one; an answer to an earlier one is dropped.
    private var loadID = 0

    public init(
        service: any ClientUpdatesService,
        timeZone: @escaping @MainActor () -> String = { TimeZone.autoupdatingCurrent.identifier },
        isSignedIn: @escaping @MainActor () -> Bool = { true },
    ) {
        self.service = service
        self.timeZone = timeZone
        self.isSignedIn = isSignedIn
    }

    /// The clients due an update, the longest due first.
    public var due: [ClientUpdateSummary] {
        list?.clients.filter(\.due.isDue) ?? []
    }

    public func load() async {
        loadID += 1
        let id = loadID
        guard isSignedIn() else {
            list = nil
            phase = .signedOut
            return
        }
        if list == nil {
            phase = .loading
        }
        do {
            let loaded = try await service.updates(timeZone: timeZone())
            // Signed out, or read again, while the answer was on its way.
            guard loadID == id else { return }
            list = loaded
            phase = .loaded
        } catch {
            guard loadID == id else { return }
            phase = .failed(message: error.message)
        }
    }

    /// The session ended: the next person sees none of it.
    public func forget() {
        loadID += 1
        list = nil
        phase = .loading
    }
}

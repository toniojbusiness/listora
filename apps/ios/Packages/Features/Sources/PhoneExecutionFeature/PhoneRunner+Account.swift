import APIClient
import Core
import Foundation

/// The device and the account signed in on it. Listora knows a device per account
/// (`registerDevice`), so the runner registers it for whoever is signed in now, and what it ran
/// for the account before stops when the account changes.
extension PhoneRunner {
    /// How many times linking tries to register the device while Listora can't be reached.
    static let registrationAttempts = 3
    static let runtimeProblem =
        "Listora couldn't start working on your shops on this \(ThisDevice.name). Close the app and open it again."

    /// Whether Listora knows this device for the account signed in now.
    var isRegistered: Bool {
        registered.map { $0.account == account() } ?? false
    }

    /// The device's APNs token changed: the server learns it on the next run.
    public func pushTokenChanged(_ token: String, environment: String) {
        pushToken = (token, environment)
        start()
    }

    /// Makes sure Listora knows this device for the account signed in, before a marketplace is
    /// linked from it: the link names the device, which Listora knows per account. It tries again
    /// a few times while Listora can't be reached, and throws why when the device still isn't
    /// registered, so linking says that instead of sending a link Listora would refuse.
    public func prepareForWork() async throws(APIFailure) {
        guard isSignedIn() else { return }
        let version = try await runtimeVersion()
        for attempt in 1 ... Self.registrationAttempts {
            do {
                try await register(installationID(), version)
                return
            } catch {
                let unreachable = error.statusCode == nil || (error.statusCode ?? 0) >= 500
                guard unreachable, attempt < Self.registrationAttempts else { throw error }
                try? await sleep(.seconds(attempt * 2))
            }
        }
    }

    /// The signed-in account changed: someone signed out, or another account signed in. The work
    /// under way was the account's before: its runs stop here, answering nothing more (the server
    /// recovers them), and nothing of it shows. Listora knows a device per account, so the device
    /// registers for the account signed in now, at once, before anything links or runs for it.
    public func accountChanged() {
        accountEpoch += 1
        registered = nil
        progressByMarketplace = [:]
        claimProblem = nil
        runProblem = nil
        nextLook = nil
        lastClaimAt = nil
        started = 0
        updateActivity()
        start()
    }

    /// What a claim needs first: the version of calls the runtime speaks, once Listora knows
    /// this device for the account signed in. `nil`, with why as the problem, when either failed.
    func readyToClaim(_ id: String) async -> Int? {
        let epoch = accountEpoch
        do {
            let version = try await runtimeVersion()
            try await register(id, version)
            return version
        } catch {
            claimFailed(error, in: epoch)
            return nil
        }
    }

    /// Keeps why a claim (started in `epoch`) failed as the problem, unless the account changed
    /// meanwhile: its own claims, asked for already, say what is wrong for it.
    func claimFailed(_ error: APIFailure, in epoch: Int) {
        if epoch == accountEpoch {
            claimProblem = error.message
        }
    }

    /// The version of calls the runtime speaks; throws why, in the seller's words, when the
    /// runtime could not start.
    private func runtimeVersion() async throws(APIFailure) -> Int {
        do {
            return try await runtime.runtimeVersion()
        } catch {
            throw APIFailure(
                statusCode: nil,
                code: "phone_runtime_unavailable",
                message: Self.runtimeProblem,
                retryable: true,
            )
        }
    }

    /// Registers the device for the account signed in, when Listora doesn't have this
    /// registration for it yet.
    private func register(_ id: String, _ version: Int) async throws(APIFailure) {
        var current = device()
        current.runtimeVersion = version
        if let pushToken {
            current.pushToken = pushToken.token
            current.pushEnvironment = pushToken.environment
        }
        let account = account()
        if let registered, registered.account == account, registered.device == current {
            return
        }
        try await service.register(installationID: id, current)
        // Another account signed in while Listora answered: it registers for itself.
        guard account == self.account() else { return }
        registered = (account, current)
    }
}

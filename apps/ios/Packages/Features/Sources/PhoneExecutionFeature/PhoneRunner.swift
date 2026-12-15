import APIClient
import Core
import Foundation
import Observation

/// Runs the marketplace work Listora's server hands this phone (docs/features/phone-execution.md):
/// it claims the work waiting for this device, runs each script call in the phone runtime, and
/// answers, until nothing waits. The server decides everything from the answers; the phone
/// never reports anything as done itself.
///
/// Marketplaces run side by side, each in a lane of its own (its own web views in the runtime):
/// the runner claims for every marketplace with no run under way, naming the runs it still runs,
/// so the server hands out one run per marketplace, delists after a sale first. It runs while the
/// app is open (at once, again whenever Listora says, and as a marketplace's run ends), after the
/// seller links a marketplace or changes a listing, on a push, on background app refresh, and
/// overnight while the phone charges. A trigger during a claim makes it look again after.
@MainActor
@Observable
public final class PhoneRunner: PhoneWorkTrigger, PhoneWorkProgressSource {
    public enum Activity: Equatable, Sendable {
        case idle
        /// Running work on these marketplaces, side by side, in order.
        case running(marketplaces: [String])
    }

    public private(set) var activity: Activity = .idle {
        didSet {
            // The phone stays awake while it works, so a run the seller watches isn't cut off.
            if (activity == .idle) != (oldValue == .idle) {
                keepAwake(activity != .idle)
            }
        }
    }

    /// Where the work running now is, one per marketplace (its step, and about how long it has
    /// left), in marketplace order; empty while nothing runs.
    public var progress: [PhoneWorkProgress] {
        progressByMarketplace.keys.sorted().compactMap { progressByMarketplace[$0] }
    }

    var progressByMarketplace: [String: PhoneWorkProgress] = [:]
    /// Why the work stopped before it was done (the app needs an update, Listora couldn't be
    /// reached, a call couldn't run here); `nil` once claims and runs get through again.
    public var problem: String? {
        claimProblem ?? runProblem
    }

    /// Why the last claim didn't get through; `nil` once one does.
    var claimProblem: String?
    /// Why a marketplace's run last stopped early; `nil` once a run gets through.
    var runProblem: String?
    public private(set) var lastRunAt: Date?
    /// How long until the next look while the app is open, as Listora said after its last claim.
    var nextLook: Duration?
    /// The open app's wait until its next look (`follow`), and whether a trigger meanwhile ended
    /// it early: the claim it started says when to look next, which can be much sooner (Listora
    /// answers 5 minutes while no marketplace runs here, seconds once one is linked).
    private var followWait: Task<Bool, any Error>?
    private var wokeEarly = false
    /// When the last claims started: the open app claims after a wait that found nothing only
    /// once `safetyClaim` passed since.
    var lastClaimAt: Date?
    /// Whether the runtime was checked against the server's since the app came to the front (or
    /// since this background run started): once is enough, since the server's changes only with
    /// a deploy.
    private var runtimeChecked = false

    let service: any PhoneWorkService
    let runtime: any PhoneRuntime
    let installationID: @Sendable () -> String
    let isSignedIn: @MainActor () -> Bool
    /// The account signed in now, by its sign-in identity; `nil` while nobody is.
    let account: @MainActor () -> String?
    private let isAppOpen: @MainActor () -> Bool
    let device: @MainActor () -> DeviceRegistration
    let sleep: @Sendable (Duration) async throws -> Void
    let now: @MainActor () -> Date
    private let keepAwake: @MainActor (Bool) -> Void
    let timings: StepTimings
    var pushToken: (token: String, environment: String)?
    /// The registration the server has, and the account it has it for (Listora knows a device
    /// per account), so a run registers only when something changed.
    var registered: (account: String?, device: DeviceRegistration)?
    /// Counts the changes of the signed-in account (`accountChanged`): work started before one
    /// was the account's before, and neither runs nor answers after it.
    var accountEpoch = 0
    /// The run each marketplace runs now, or still ends for the account before.
    private var lanes: [String: Lane] = [:]
    /// The claims under way, for every marketplace with no run.
    private var claiming: Task<Void, Never>?
    private var again = false
    /// Runs started since the phone was last idle: at most `maxRuns`, so a stretch of work ends.
    var started = 0
    private let maxRuns: Int
    private var claimsDone: [CheckedContinuation<Void, Never>] = []
    private var idle: [CheckedContinuation<Void, Never>] = []
    /// The wait between looks while the app is open when Listora said nothing (it couldn't be
    /// reached).
    static let fallbackLook: Duration = .seconds(30)

    private struct Lane {
        let run: PhoneRun
        let task: Task<Void, Never>
        /// The `accountEpoch` the run was claimed in.
        let epoch: Int
    }

    /// The runs of the account signed in now. A run of the account before still holds its
    /// marketplace's lane until its call ends, so the next run there waits for it.
    private var running: [Lane] {
        lanes.values.filter { $0.epoch == accountEpoch }
    }

    public convenience init(
        service: any PhoneWorkService,
        runtime: any PhoneRuntime,
        installationID: @escaping @Sendable () -> String = Installation.id,
        isSignedIn: @escaping @MainActor () -> Bool,
        account: @escaping @MainActor () -> String? = { nil },
        isAppOpen: @escaping @MainActor () -> Bool = { false },
        device: @escaping @MainActor () -> DeviceRegistration,
        maxRuns: Int = 50,
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        keepAwake: @escaping @MainActor (Bool) -> Void = { _ in },
    ) {
        self.init(
            service: service,
            runtime: runtime,
            installationID: installationID,
            isSignedIn: isSignedIn,
            account: account,
            isAppOpen: isAppOpen,
            device: device,
            maxRuns: maxRuns,
            sleep: sleep,
            keepAwake: keepAwake,
            timings: StepTimings(),
        )
    }

    init(
        service: any PhoneWorkService,
        runtime: any PhoneRuntime,
        installationID: @escaping @Sendable () -> String = Installation.id,
        isSignedIn: @escaping @MainActor () -> Bool,
        account: @escaping @MainActor () -> String? = { nil },
        isAppOpen: @escaping @MainActor () -> Bool = { false },
        device: @escaping @MainActor () -> DeviceRegistration,
        maxRuns: Int = 50,
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        keepAwake: @escaping @MainActor (Bool) -> Void = { _ in },
        timings: StepTimings,
        now: @escaping @MainActor () -> Date = Date.init,
    ) {
        self.service = service
        self.runtime = runtime
        self.installationID = installationID
        self.isSignedIn = isSignedIn
        self.account = account
        self.isAppOpen = isAppOpen
        self.device = device
        self.maxRuns = maxRuns
        self.sleep = sleep
        self.keepAwake = keepAwake
        self.timings = timings
        self.now = now
        runtime.observeSteps { [weak self] step in self?.stepStarted(step) }
    }

    /// Runs the waiting work now, in the background of the app; returns at once.
    public func runPhoneWork(_: PhoneWorkReason) {
        start()
    }

    /// Runs the waiting work and returns when it is all done, on every marketplace (a background
    /// task, a push).
    public func runUntilDone(_ reason: PhoneWorkReason) async {
        runtimeChecked = false
        runPhoneWork(reason)
        await whenIdle()
    }

    /// While the app is open: runs the waiting work now, then looks again the moment Listora says
    /// work reached this phone (`waitForWork`; on its own timer when Listora can't say) and as a
    /// marketplace's run ends, so work queued or due meanwhile (a delist after a sale) starts
    /// within a second with no push (iOS may drop one, and a personal team's build gets none),
    /// even while another marketplace works. A wait that found nothing claims nothing, but for a
    /// claim every `safetyClaim`, so the idle app stays quiet and the phone's radio can sleep.
    /// The runtime keeps a web view per marketplace ready meanwhile, and is checked against the
    /// server's once. Returns once the calling task is canceled (the app left).
    public func follow() async {
        runtime.keepWarm(true)
        defer { runtime.keepWarm(false) }
        runtimeChecked = false
        var claim = true
        while !Task.isCancelled {
            if claim {
                start()
            }
            // A trigger meanwhile (linking, a change in the app, a push) started the claims
            // already: wait for them, then look again when their last claim said.
            await whenClaimed()
            let wait = Task { try await self.waitForWork() }
            followWait = wait
            do {
                claim = try await withTaskCancellationHandler {
                    try await wait.value
                } onCancel: {
                    wait.cancel()
                }
            } catch {
                guard wokeEarly, !Task.isCancelled else {
                    followWait = nil
                    return
                }
                claim = false
            }
            wokeEarly = false
            followWait = nil
        }
    }
}

/// The claims, each marketplace's lane, and the calls of a run.
extension PhoneRunner {
    /// Claims work for every marketplace with no run under way (a trigger during the claims
    /// makes them look again once they end).
    func start() {
        if let followWait {
            wokeEarly = true
            followWait.cancel()
        }
        if claiming != nil {
            again = true
            return
        }
        claiming = Task { @MainActor in
            repeat {
                again = false
                await claimAll()
            } while again
            claiming = nil
            let waiting = claimsDone
            claimsDone = []
            waiting.forEach { $0.resume() }
            finishIfIdle()
        }
    }

    /// Claims until nothing (more) waits for a free marketplace, starting each claimed run in
    /// its marketplace's lane at once.
    private func claimAll() async {
        // Only a claim that found nothing says when to look next.
        nextLook = nil
        guard isSignedIn() else { return }
        let epoch = accountEpoch
        lastClaimAt = now()
        // The scripts the server runs its answers through, when they changed since the app came
        // to the front; only while no marketplace runs, since a new runtime replaces their web
        // views. A check the server didn't answer is tried again at the next claim.
        if !runtimeChecked, lanes.isEmpty {
            runtimeChecked = await runtime.refresh()
        }
        let id = installationID()
        guard let version = await readyToClaim(id) else { return }
        while started < maxRuns, epoch == accountEpoch {
            let claimed: PhoneClaim
            do {
                claimed = try await service.claim(
                    installationID: id,
                    runtimeVersion: version,
                    running: running.map(\.run.id).sorted(),
                    appOpen: isAppOpen(),
                )
            } catch {
                claimFailed(error, in: epoch)
                return
            }
            // The account changed while Listora answered: the run is not this account's to run,
            // and the server recovers it.
            guard epoch == accountEpoch else { return }
            guard let run = claimed.run else {
                claimProblem = nil
                nextLook = claimed.nextClaimIn
                return
            }
            started += 1
            startLane(run, installationID: id)
        }
    }

    /// Runs the claimed run in its marketplace's lane; once it ends, the marketplace is free and
    /// the runner claims again. The server hands out one run per marketplace at a time; should it
    /// hand out another, that one waits for the first.
    private func startLane(_ run: PhoneRun, installationID id: String) {
        let before = lanes[run.marketplace]?.task
        let epoch = accountEpoch
        let task = Task { @MainActor in
            await before?.value
            let finished = await runCalls(of: run, installationID: id, epoch: epoch)
            if lanes[run.marketplace]?.run.id == run.id {
                lanes[run.marketplace] = nil
                if epoch == accountEpoch {
                    progressByMarketplace[run.marketplace] = nil
                }
            }
            updateActivity()
            if finished {
                NotificationCenter.default.post(name: .phoneWorkFinished, object: nil)
                start()
            }
            finishIfIdle()
        }
        lanes[run.marketplace] = Lane(run: run, task: task, epoch: epoch)
        updateActivity()
    }

    func updateActivity() {
        let marketplaces = running.map(\.run.marketplace).sorted()
        activity = marketplaces.isEmpty ? .idle : .running(marketplaces: marketplaces)
    }

    /// Returns once the claims under way (if any) ended.
    private func whenClaimed() async {
        guard claiming != nil else { return }
        await withCheckedContinuation { claimsDone.append($0) }
    }

    /// Returns once nothing runs or claims.
    private func whenIdle() async {
        guard claiming != nil || !lanes.isEmpty else { return }
        await withCheckedContinuation { idle.append($0) }
    }

    private func finishIfIdle() {
        guard claiming == nil, lanes.isEmpty else { return }
        started = 0
        lastRunAt = Date()
        let waiting = idle
        idle = []
        waiting.forEach { $0.resume() }
    }

    /// Runs each call of the run and answers it, until the run is over; `false` when a call
    /// could not run on this phone (the run stops; the server recovers the work), and when the
    /// account that claimed the run (in `epoch`) is no longer the one signed in: the run then
    /// stops before its next call, and a call that ran meanwhile is not answered.
    private func runCalls(of claimed: PhoneRun, installationID id: String, epoch: Int) async -> Bool {
        var run = claimed
        while let call = run.call {
            guard epoch == accountEpoch else { return false }
            track(run)
            timings.begin(run.marketplace)
            let answer: Data
            var ran = true
            do {
                answer = try await runtime.run(call.input, marketplace: run.marketplace)
            } catch {
                // The server hears why: the work fails visibly and waits its backoff, never handed
                // straight back (unsent, the work is recovered at the next claim or lease lapse).
                answer = Self.notRun(error)
                ran = false
            }
            timings.finish(run.marketplace, completed: ran && Self.ranToTheEnd(answer))
            guard epoch == accountEpoch else { return false }
            let next = await send(answer, for: call, of: run, installationID: id, epoch: epoch)
            guard epoch == accountEpoch else { return false }
            if !ran {
                runProblem = "Listora couldn't run this on your \(ThisDevice.name)."
            }
            guard let next else { return ran }
            run = next
        }
        return true
    }
}

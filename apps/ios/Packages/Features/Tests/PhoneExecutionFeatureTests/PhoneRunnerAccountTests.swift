import APIClient
import Core
import Foundation
import Testing
@testable import PhoneExecutionFeature

/// The phone runner when the signed-in account changes while the app runs (a sign-out, then
/// another account's sign-in on the same device): Listora knows a device per account, so the
/// device registers for the account signed in now before it claims or links, and nothing of the
/// account before runs or answers under the next one.
@MainActor
struct PhoneRunnerAccountTests {
    /// Who is signed in on the device, as the session store says.
    @MainActor
    final class Session {
        var account: String?

        init(_ account: String?) {
            self.account = account
        }
    }

    @Test
    func `another account signing in on the running app registers this device for it, then claims`() async {
        let service = FakeWorkService(claims: [.none])
        let session = Session("seller-a")
        let runner = makeRunner(service, FakeRuntime(), session)
        await service.arrive(as: "seller-a")
        await runner.runUntilDone(.opened)

        // The first account signs out, and another signs in, with the app still running.
        session.account = nil
        runner.accountChanged()
        session.account = "seller-b"
        await service.arrive(as: "seller-b")
        runner.accountChanged()
        await runner.runUntilDone(.opened)

        // Nothing about the device changed, but Listora knew it for the first account only.
        #expect(await service.registeredFor == ["seller-a", "seller-b"])
        #expect(await service.claims >= 2)
        #expect(runner.problem == nil)
        #expect(runner.isRegistered)
    }

    @Test
    func `registers for the account signed in now even when nothing said the account changed`() async {
        let service = FakeWorkService(claims: [.none])
        let session = Session("seller-a")
        let runner = makeRunner(service, FakeRuntime(), session)
        await service.arrive(as: "seller-a")
        await runner.runUntilDone(.opened)

        session.account = "seller-b"
        await service.arrive(as: "seller-b")
        #expect(!runner.isRegistered)
        await runner.runUntilDone(.opened)

        #expect(await service.registeredFor == ["seller-a", "seller-b"])
        #expect(runner.problem == nil)
    }

    @Test
    func `a link from another account registers this device for it first`() async throws {
        let service = FakeWorkService(claims: [.none])
        let session = Session("seller-a")
        let runner = makeRunner(service, FakeRuntime(), session)
        await service.arrive(as: "seller-a")
        try await runner.prepareForWork()

        session.account = "seller-b"
        await service.arrive(as: "seller-b")
        try await runner.prepareForWork()
        try await runner.prepareForWork()

        #expect(await service.registeredFor == ["seller-a", "seller-b"])
    }

    @Test
    func `a link tries again while Listora can't be reached, and goes on once the device is registered`() async throws {
        let service = FakeWorkService(claims: [.none])
        await service.script(registerFailures: [Self.unreachable, Self.unreachable])
        let sleeps = Sleeps(until: .max)
        let runner = makeRunner(service, FakeRuntime(), Session("seller-a"), sleep: { try await sleeps.sleep($0) })

        try await runner.prepareForWork()

        #expect(await service.registerAttempts == 3)
        #expect(await service.registrations.count == 1)
        #expect(sleeps.slept == [.seconds(2), .seconds(4)])
        #expect(runner.isRegistered)
    }

    @Test
    func `a link says why when the device could not be registered`() async {
        let service = FakeWorkService(claims: [.none])
        await service.script(registerFailures: [Self.unreachable, Self.unreachable, Self.unreachable])
        let runner = makeRunner(service, FakeRuntime(), Session("seller-a"))

        await #expect(throws: Self.unreachable) {
            try await runner.prepareForWork()
        }
        #expect(await service.registerAttempts == 3)
        #expect(!runner.isRegistered)

        // A refusal that trying again can't change is said at once.
        let refused = APIFailure(statusCode: 422, code: "validation_failed", message: "No.", retryable: false)
        await service.script(registerFailures: [refused])
        await #expect(throws: refused) {
            try await runner.prepareForWork()
        }
        #expect(await service.registerAttempts == 4)
    }

    @Test
    func `a run under way when the account signs out answers nothing more, and its next call never runs`() async {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-1", purpose: "operation", marketplace: "depop", call: .call(0))),
            .none,
        ])
        await service.script(answers: [
            "run-1": [.run(PhoneRun(id: "run-1", purpose: "operation", marketplace: "depop", call: .call(1))), .over],
        ])
        let runtime = FakeRuntime()
        let session = Session("seller-a")
        let runner = makeRunner(service, runtime, session)
        runtime.onRun = {
            session.account = nil
            runner.accountChanged()
            // What the run showed goes at once, while its call still ends.
            #expect(runner.activity == .idle)
            #expect(runner.progress.isEmpty)
        }

        await runner.runUntilDone(.opened)

        #expect(runtime.ran == ["depop:0"])
        #expect(await service.answered.isEmpty)
        #expect(runner.activity == .idle)
        #expect(runner.problem == nil)
        // Signed out: nothing more is claimed.
        #expect(await service.claims == 2)
    }

    @Test
    func `the next account's run waits for the call the account before still runs on that marketplace`() async {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-a", purpose: "operation", marketplace: "depop", call: .call(0))),
            .none,
            .run(PhoneRun(id: "run-b", purpose: "session_check", marketplace: "depop", call: .call(7))),
            .none,
        ])
        await service.script(answers: ["run-a": [.over], "run-b": [.over]])
        let runtime = FakeRuntime()
        runtime.slow = ["depop"]
        let session = Session("seller-a")
        let runner = makeRunner(service, runtime, session)
        runtime.onRun = {
            session.account = "seller-b"
            runner.accountChanged()
        }

        await runner.runUntilDone(.opened)

        // One call at a time in the marketplace's web view, and only the second account's answered.
        #expect(runtime.finished == ["depop:0", "depop:7"])
        #expect(runtime.maxConcurrent == 1)
        #expect(await service.answered == ["run-b:7"])
        // The second account's claims named none of the first one's runs as still running.
        #expect(await service.claimedWith.map(\.running) == [[], ["run-a"], [], ["run-b"], []])
        #expect(runner.activity == .idle)
        #expect(runner.problem == nil)
    }

    private static let unreachable = APIFailure(
        statusCode: nil, code: "network_unavailable", message: "Listora couldn't be reached.", retryable: true,
    )

    private func makeRunner(
        _ service: FakeWorkService,
        _ runtime: FakeRuntime,
        _ session: Session,
        sleep: @escaping @Sendable (Duration) async throws -> Void = { _ in },
    ) -> PhoneRunner {
        PhoneRunner(
            service: service,
            runtime: runtime,
            installationID: { "install-1" },
            isSignedIn: { session.account != nil },
            account: { session.account },
            device: { DeviceRegistration(name: "Test iPad", appVersion: "1.0", runtimeVersion: 0) },
            sleep: sleep,
        )
    }
}

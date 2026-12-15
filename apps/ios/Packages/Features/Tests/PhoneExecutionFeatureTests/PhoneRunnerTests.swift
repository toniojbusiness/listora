import APIClient
import Core
import Foundation
import Testing
@testable import PhoneExecutionFeature

/// The phone runner against a scripted server and runtime: it runs every call the server hands
/// this phone, answers each, and stops only when nothing waits. It never decides an outcome.
@MainActor
struct PhoneRunnerTests {
    @Test
    func `runs each call of the work waiting for this phone and answers it, until none waits`() async {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-1", purpose: "listing", marketplace: "depop", call: .call(0))),
            .run(PhoneRun(id: "run-2", purpose: "sale_check", marketplace: "mercari", call: .call(0))),
            .none,
        ])
        await service.script(answers: [
            "run-1": [.run(PhoneRun(id: "run-1", purpose: "listing", marketplace: "depop", call: .call(1))), .over],
            "run-2": [.over],
        ])
        let runtime = FakeRuntime()
        let runner = makeRunner(service, runtime)

        await runner.runUntilDone(.opened)

        // The two marketplaces run side by side, each run's calls in order.
        #expect(runtime.ran.filter { $0.hasPrefix("depop") } == ["depop:0", "depop:1"])
        #expect(runtime.ran.contains("mercari:0"))
        let answered = await service.answered
        #expect(answered.filter { $0.hasPrefix("run-1") } == ["run-1:0", "run-1:1"])
        #expect(answered.contains("run-2:0"))
        // Two runs, a claim that found nothing, and one more as each run ends.
        #expect(await service.claims >= 3)
        #expect(await service.registrations.map(\.runtimeVersion) == [1])
        #expect(runner.activity == .idle)
        #expect(runner.problem == nil)
        #expect(runner.lastRunAt != nil)
    }

    @Test
    func `while the app is open, it claims the moment Listora says work reached this phone`() async {
        // A delist after a sale is handed to the phone while the app waits: Listora answers the
        // wait at once, and the app claims it then, not when the claim's 5 seconds run out.
        let service = FakeWorkService(claims: [
            .wait(.seconds(5)),
            .run(PhoneRun(id: "run-1", purpose: "operation", marketplace: "depop", call: .call(0))),
            .wait(.seconds(5)),
        ])
        await service.script(answers: ["run-1": [.over]])
        await service.script(waits: [true])
        let runtime = FakeRuntime()
        let sleeps = Sleeps(until: 2)
        let runner = makeRunner(service, runtime, sleep: { try await sleeps.sleep($0) })

        await runner.follow()

        #expect(runtime.ran == ["depop:0"])
        #expect(await service.waited == [.seconds(20)])
        // The wait answered at once: the next look kept to one a second, never the claim's 5 s.
        #expect(sleeps.slept.first.map { $0 <= .seconds(1) } == true)
        // A server that can't wait (none left here) gets the claim's own wait instead.
        #expect(sleeps.slept.contains(.seconds(5)))
    }

    @Test
    func `while the app is open, it looks again when Listora says, so a check tried again later runs`() async {
        // The first attempt of a check failed and the check is due again in 3 seconds: nothing
        // else (no push, no reopening) brings the phone back to it.
        let service = FakeWorkService(claims: [
            .wait(.seconds(3)),
            .run(PhoneRun(id: "run-1", purpose: "session_check", marketplace: "poshmark", call: .call(0))),
            .wait(.seconds(10)),
        ])
        await service.script(answers: ["run-1": [.over]])
        let runtime = FakeRuntime()
        let sleeps = Sleeps(until: 2)
        let runner = makeRunner(service, runtime, sleep: { try await sleeps.sleep($0) })

        await runner.follow()

        #expect(Array(sleeps.slept.prefix(2)) == [.seconds(3), .seconds(10)])
        #expect(runtime.ran == ["poshmark:0"])
        #expect(await service.claims >= 3)
    }

    @Test
    func `while the app is open, a run started during the wait ends it, so the next look follows that run`() async {
        // Nothing ran here when the app opened, so Listora said to look again in 5 minutes. The
        // seller then links a marketplace: its run learns to look again in 10 seconds, which
        // brings work queued meanwhile (a sale's delists) within seconds, not minutes.
        let service = FakeWorkService(claims: [
            .wait(.seconds(300)),
            .run(PhoneRun(id: "run-1", purpose: "session_check", marketplace: "poshmark", call: .call(0))),
            .wait(.seconds(10)),
        ])
        await service.script(answers: ["run-1": [.over]])
        let runtime = FakeRuntime()
        var runner: PhoneRunner?
        let sleeps = InterruptedSleeps { runner?.runPhoneWork(.userAction) }
        runner = makeRunner(service, runtime, sleep: { try await sleeps.sleep($0) })

        await runner?.follow()

        #expect(Array(sleeps.slept.prefix(2)) == [.seconds(300), .seconds(10)])
        #expect(runtime.ran == ["poshmark:0"])
        #expect(await service.claims >= 3)
    }

    @Test
    func `while the app is open, it keeps looking while Listora can't be reached`() async {
        let service = FakeWorkService(claims: [.unreachable, .none])
        let sleeps = Sleeps(until: 2)
        let runner = makeRunner(service, FakeRuntime(), sleep: { try await sleeps.sleep($0) })

        await runner.follow()

        #expect(sleeps.slept == [PhoneRunner.fallbackLook, PhoneRunner.fallbackLook])
        #expect(await service.claims == 2)
        #expect(runner.problem == nil)
    }

    @Test
    func `does nothing while signed out`() async {
        let service = FakeWorkService(claims: [.none])
        let runner = makeRunner(service, FakeRuntime(), signedIn: false)

        await runner.runUntilDone(.opened)

        #expect(await service.claims == 0)
        #expect(await service.registrations.isEmpty)
    }

    @Test
    func `a trigger during a run looks for work again, and one marketplace runs one run at a time`() async {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-1", purpose: "listing", marketplace: "depop", call: .call(0))),
            .none,
            .run(PhoneRun(id: "run-2", purpose: "sale_check", marketplace: "depop", call: .call(0))),
            .none,
        ])
        await service.script(answers: ["run-1": [.over], "run-2": [.over]])
        let runtime = FakeRuntime()
        let runner = makeRunner(service, runtime)
        // The push for the second sale arrives while the first run is under way.
        runtime.onRun = { runner.runPhoneWork(.push) }

        await runner.runUntilDone(.opened)

        #expect(runtime.ran == ["depop:0", "depop:0"])
        #expect(runtime.maxConcurrent == 1)
        // The server already knows this device: the second run does not register it again.
        #expect(await service.registrations.count == 1)
        #expect(runner.activity == .idle)
    }

    @Test
    func `answers again while Listora can't be reached, with the same answer`() async {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-1", purpose: "listing", marketplace: "depop", call: .call(0))),
            .none,
        ])
        await service.script(answers: ["run-1": [.unreachable, .over]])
        let runner = makeRunner(service, FakeRuntime())

        await runner.runUntilDone(.opened)

        #expect(await service.answered == ["run-1:0", "run-1:0"])
        #expect(await service.answers.allSatisfy { $0 == FakeRuntime.answer })
        #expect(runner.problem == nil)
    }

    @Test
    func `stops answering a run the server moved on from, and claims the next`() async {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-1", purpose: "listing", marketplace: "depop", call: .call(0))),
            .none,
        ])
        await service.script(answers: ["run-1": [.conflict]])
        let runner = makeRunner(service, FakeRuntime())

        await runner.runUntilDone(.opened)

        #expect(await service.answered == ["run-1:0"])
        // The run's end claims the next.
        #expect(await service.claims == 3)
        #expect(runner.problem == nil)
    }

    @Test
    func `says why when Listora can't be reached, and leaves the work for the next run`() async {
        let service = FakeWorkService(claims: [.unreachable])
        let runner = makeRunner(service, FakeRuntime())

        await runner.runUntilDone(.backgroundRefresh)

        #expect(runner.problem == "Listora couldn't be reached.")
        #expect(runner.activity == .idle)
    }

    @Test
    func `a call the runtime could not run is answered as not run, with why`() async throws {
        let service = FakeWorkService(claims: [
            .run(PhoneRun(id: "run-1", purpose: "sale_check", marketplace: "depop", call: .call(0))),
            .none,
        ])
        let runtime = FakeRuntime()
        runtime.fails = true
        let runner = makeRunner(service, runtime)

        await runner.runUntilDone(.opened)

        // The server fails the work visibly and tries it again later, instead of handing it back.
        #expect(await service.answered == ["run-1:0"])
        let answer = try #require(await service.answers.first)
        let object = try #require(try JSONSerialization.jsonObject(with: answer) as? [String: String])
        #expect(object["type"] == "not_run")
        #expect(object["message"]?.contains("invalidAnswer") == true)
        #expect(runner.problem == "Listora couldn't run this on your \(ThisDevice.name).")
    }

    @Test
    func `registers again when the push token arrives`() async {
        let service = FakeWorkService(claims: [.none, .none])
        let runner = makeRunner(service, FakeRuntime())
        await runner.runUntilDone(.opened)

        runner.pushTokenChanged("ab12", environment: "sandbox")
        await runner.runUntilDone(.opened)

        let registrations = await service.registrations
        #expect(registrations.count == 2)
        #expect(registrations.last?.pushToken == "ab12")
        #expect(registrations.last?.pushEnvironment == "sandbox")
    }

    @Test
    func `registers this phone before a link names it, once`() async throws {
        let service = FakeWorkService(claims: [.none])
        let runner = makeRunner(service, FakeRuntime())

        try await runner.prepareForWork()
        try await runner.prepareForWork()
        await runner.runUntilDone(.userAction)

        #expect(await service.registrations.count == 1)
    }

    private func makeRunner(
        _ service: FakeWorkService,
        _ runtime: FakeRuntime,
        signedIn: Bool = true,
        sleep: @escaping @Sendable (Duration) async throws -> Void = { _ in },
    ) -> PhoneRunner {
        PhoneRunner(
            service: service,
            runtime: runtime,
            installationID: { "install-1" },
            isSignedIn: { signedIn },
            device: { DeviceRegistration(name: "Test iPhone", appVersion: "1.0", runtimeVersion: 0) },
            sleep: sleep,
        )
    }
}

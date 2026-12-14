import Foundation
import Testing
@testable import BackupFeature

/// What the app sees of the feature: the Settings row's line, and the refresh at app open.
@MainActor
struct BackupEnvironmentTests: BackupModelSuite {
    let fixture = BackupModelFixture()

    private func environment() -> BackupEnvironment {
        BackupEnvironment(dependencies: fixture.dependencies(), onSignIn: {})
    }

    @Test
    func `the row has no line until the device's copies were read`() async {
        let environment = environment()
        #expect(environment.summary == nil)
        await environment.refresh()
        #expect(environment.summary == BackupSummary(text: "No full backup yet", needsAttention: false))
    }

    @Test
    func `a refresh returns at once and this week's backup is made behind it`() async {
        let environment = environment()
        #expect(passwords.save(Sample.password, for: TestSession.first))
        await environment.refresh()
        // Read already, though the backup is still to be made.
        #expect(environment.summary?.text == "Weekly backup on · none made yet")
        // A second refresh meanwhile starts no second backup.
        await environment.refresh()
        await environment.weeklyRun?.value
        #expect(fullCalls == 1)
        #expect(environment.weeklyRun == nil)
        #expect(environment.summary?.text == "Last full backup today · weekly on")

        // Nothing is due at the next opening.
        await environment.refresh()
        await environment.weeklyRun?.value
        #expect(fullCalls == 1)
    }

    @Test
    func `signing out leaves the row without a line`() async {
        let environment = environment()
        await environment.refresh()
        environment.signedOut()
        #expect(environment.summary == nil)
    }
}

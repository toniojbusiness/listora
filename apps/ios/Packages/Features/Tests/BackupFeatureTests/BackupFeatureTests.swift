import Testing
@testable import BackupFeature

/// The feature's tests. The target is registered with the feature's (Package.swift, and the
/// scheme in apps/ios/project.yml), so its tests run with `make ios-test` from the first one.
struct BackupFeatureTests {
    @Test
    func `the feature is linked into the app`() {
        #expect(String(describing: BackupFeature.self) == "BackupFeature")
    }
}

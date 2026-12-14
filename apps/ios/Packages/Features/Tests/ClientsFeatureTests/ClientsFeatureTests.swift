import Testing
@testable import ClientsFeature

/// The feature's tests. The target is registered with the feature's (Package.swift, and the
/// scheme in apps/ios/project.yml), so its tests run with `make ios-test` from the first one.
struct ClientsFeatureTests {
    @Test
    func `the feature is linked into the app`() {
        #expect(String(describing: ClientsFeature.self) == "ClientsFeature")
    }
}

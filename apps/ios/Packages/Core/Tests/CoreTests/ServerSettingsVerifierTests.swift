import Core
import Foundation
import Testing

struct ServerSettingsVerifierTests {
    private func verifier(seeds: [Data] = [SettingsFile.seed]) throws -> ServerSettingsVerifier {
        try ServerSettingsVerifier(publicKeys: seeds.map { try SettingsFile.publicKey(seed: $0) })
    }

    @Test
    func `the file the tool signed verifies and says what the tool wrote`() throws {
        let url = try #require(Bundle.module.url(forResource: "Fixtures/server-settings", withExtension: "json"))
        let settings = try verifier().verify(Data(contentsOf: url))
        #expect(settings.sequence == 12)
        #expect(settings.apiBaseURL == URL(string: "https://api.listora.example"))
        #expect(settings.mediaBaseURL == URL(string: "https://media.listora.example"))
        #expect(settings.cognito.region == "us-east-1")
        #expect(settings.cognito.clientID == "1example23456789")
        #expect(settings.userPoolID == "us-east-1_AbCdEf123")
        #expect(settings.notice == "Listora has moved. Sign in again to carry on.")
    }

    @Test
    func `the photo host and the notice can be left out`() throws {
        let file = try SettingsFile.signed(SettingsFile.payload(media: nil, notice: nil))
        let settings = try verifier().verify(file)
        #expect(settings.mediaBaseURL == nil)
        #expect(settings.notice == nil)
        let blank = try SettingsFile.signed(SettingsFile.payload(notice: "  "))
        #expect(try verifier().verify(blank).notice == nil)
    }

    @Test
    func `a file changed after it was signed is refused`() throws {
        let file = try SettingsFile.signed()
        let moved = try SettingsFile.tampered(file) { $0["apiBaseURL"] = "https://elsewhere.example" }
        #expect(throws: ServerSettingsError.badSignature) { try verifier().verify(moved) }
        let raised = try SettingsFile.tampered(file) { $0["sequence"] = 99 }
        #expect(throws: ServerSettingsError.badSignature) { try verifier().verify(raised) }
    }

    @Test
    func `a file signed by a key the app was not built with is refused`() throws {
        let file = try SettingsFile.signed(seed: SettingsFile.otherSeed)
        #expect(throws: ServerSettingsError.badSignature) { try verifier().verify(file) }
        #expect(throws: ServerSettingsError.badSignature) { try ServerSettingsVerifier(publicKeys: []).verify(file) }
        // A build may trust a spare key as well.
        let both = try verifier(seeds: [SettingsFile.seed, SettingsFile.otherSeed])
        #expect(try both.verify(file).sequence == 12)
    }

    @Test
    func `a file with no signature, another layout, or too many bytes is refused`() throws {
        let file = try SettingsFile.signed()
        var envelope = try #require(JSONSerialization.jsonObject(with: file) as? [String: Any])
        envelope["signature"] = nil
        let unsigned = try JSONSerialization.data(withJSONObject: envelope)
        #expect(throws: ServerSettingsError.unreadable) { try verifier().verify(unsigned) }
        // Signed for another layout: its signature does not carry over to this one.
        let otherLayout = try SettingsFile.signed(format: "listora-app-config/2")
        #expect(throws: ServerSettingsError.unreadable) { try verifier().verify(otherLayout) }
        var renamed = try #require(JSONSerialization.jsonObject(with: otherLayout) as? [String: Any])
        renamed["format"] = ServerSettingsVerifier.format
        let relabelled = try JSONSerialization.data(withJSONObject: renamed)
        #expect(throws: ServerSettingsError.badSignature) { try verifier().verify(relabelled) }
        #expect(throws: ServerSettingsError.unreadable) { try verifier().verify(Data("not json".utf8)) }
        let huge = try SettingsFile.signed(SettingsFile.payload(notice: String(repeating: "x", count: 20000)))
        #expect(throws: ServerSettingsError.unreadable) { try verifier().verify(huge) }
    }

    @Test(arguments: [
        ("http://api.listora.example", "apiBaseURL"),
        ("https://user:pw@api.listora.example", "apiBaseURL"),
        ("https://api.listora.example/?key=1", "apiBaseURL"),
        ("api.listora.example", "apiBaseURL"),
        ("ftp://api.listora.example", "apiBaseURL"),
    ])
    func `a signed file whose API address is not plain https is refused`(address: String, field: String) throws {
        let file = try SettingsFile.signed(SettingsFile.payload(api: address))
        #expect(throws: ServerSettingsError.invalid(field)) { try verifier().verify(file) }
    }

    @Test
    func `a signed file with a value out of form is refused`() throws {
        let cases: [([String: Any], ServerSettingsError)] = [
            (SettingsFile.payload(media: "http://media.listora.example"), .invalid("mediaBaseURL")),
            (SettingsFile.payload(sequence: 0), .invalid("sequence")),
            (SettingsFile.payload(region: "virginia"), .invalid("signIn")),
            (SettingsFile.payload(pool: "eu-west-1_AbCdEf123"), .invalid("signIn.userPoolId")),
            (SettingsFile.payload(client: "has space"), .invalid("signIn")),
            (SettingsFile.payload(notice: String(repeating: "x", count: 501)), .invalid("notice")),
            (["sequence": 3], .unreadable),
            (SettingsFile.payload().merging(["sequence": 1.5]) { _, new in new }, .unreadable),
        ]
        for (payload, error) in cases {
            let file = try SettingsFile.signed(payload)
            #expect(throws: error) { try verifier().verify(file) }
        }
    }

    @Test
    func `a session belongs to the API and the sign-in pool, not to the photo host or the notice`() throws {
        let settings = try verifier().verify(SettingsFile.signed())
        let sameServer = try verifier().verify(SettingsFile.signed(
            SettingsFile.payload(sequence: 13, media: nil, notice: "Back soon."),
        ))
        #expect(sameServer.identity == settings.identity)
        for moved in [
            SettingsFile.payload(api: "https://api2.listora.example"),
            SettingsFile.payload(pool: "us-east-1_Zz9"),
            SettingsFile.payload(client: "2example"),
            SettingsFile.payload(region: "us-west-2", pool: "us-west-2_AbCdEf123"),
        ] {
            #expect(try verifier().verify(SettingsFile.signed(moved)).identity != settings.identity)
        }
    }
}

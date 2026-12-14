import Foundation
import Testing
@testable import Core

struct ServerDiscoveryTests {
    private let host = SettingsHost()
    private let store = InMemoryServerSettingsStore()
    private let clock = SettingsClock()

    /// The app, started: what a launch builds from the build's lists and the kept file.
    private func launch(urls: [URL] = [SettingsHost.first]) throws -> ServerDiscovery {
        let configuration = try ServerDiscoveryConfiguration(urls: urls, publicKeys: [SettingsFile.publicKey()])
        return ServerDiscovery(
            configuration: configuration,
            store: store,
            fetch: { [host] url in await host.fetch(url) },
            now: { [clock] in clock.now },
        )
    }

    @Test
    func `before any file the server is unknown, and the first good file is accepted and kept`() async throws {
        let discovery = try launch()
        #expect(discovery.current == nil)
        #expect(discovery.apiBaseURL == ServerDiscoveryConfiguration.unknownServer)
        #expect(await discovery.refresh() == nil, "nothing is published yet")

        let file = try SettingsFile.signed()
        host.serve(file)
        let settings = try #require(await discovery.refresh())
        #expect(settings.sequence == 12)
        #expect(discovery.apiBaseURL == URL(string: "https://api.listora.example"))
        #expect(store.load()?.file == file, "kept as it was fetched")
    }

    @Test
    func `the photo hosts are the ones the settings in force name, and none before any`() async throws {
        let discovery = try launch()
        #expect(discovery.photoHosts.isEmpty, "not even the address that never resolves")

        try host.serve(SettingsFile.signed())
        await discovery.refresh()
        #expect(discovery.photoHosts.map(\.absoluteString) == [
            "https://api.listora.example",
            "https://media.listora.example",
        ])

        try host.serve(SettingsFile.signed(
            SettingsFile.payload(sequence: 13, api: "https://api2.listora.example", media: nil),
        ))
        await discovery.refresh()
        #expect(discovery.photoHosts.map(\.absoluteString) == ["https://api2.listora.example"])
    }

    @Test
    func `the kept file serves the next launch before anything is fetched`() async throws {
        try host.serve(SettingsFile.signed())
        _ = try await launch().refresh()
        host.serve(nil)

        let relaunched = try launch()
        #expect(relaunched.current?.sequence == 12)
        #expect(host.fetches.count == 1, "the launch itself fetched nothing")
        #expect(await relaunched.refresh()?.sequence == 12, "the address is down: the kept file stays")
    }

    @Test
    func `a kept file changed on the device is ignored`() throws {
        let file = try SettingsFile.signed()
        try store.save(KeptServerSettings(
            file: SettingsFile.tampered(file) { $0["apiBaseURL"] = "https://elsewhere.example" },
        ))
        #expect(try launch().current == nil)
    }

    @Test
    func `an older file, or another with the same number, never replaces the kept one`() async throws {
        let discovery = try launch()
        try host.serve(SettingsFile.signed())
        await discovery.refresh()

        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 11, api: "https://old.listora.example")))
        #expect(await discovery.refresh()?.apiBaseURL == URL(string: "https://api.listora.example"))
        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 12, api: "https://twin.listora.example")))
        #expect(await discovery.refresh()?.apiBaseURL == URL(string: "https://api.listora.example"))
        #expect(try launch().current?.sequence == 12, "the kept file is still the good one")

        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 13, api: "https://new.listora.example")))
        #expect(await discovery.refresh()?.apiBaseURL == URL(string: "https://new.listora.example"))
        #expect(try launch().current?.sequence == 13)
    }

    @Test
    func `a tampered, unsigned, wrongly signed, or http file is ignored and the last good one kept`() async throws {
        let discovery = try launch()
        let good = try SettingsFile.signed()
        host.serve(good)
        await discovery.refresh()

        let newer = SettingsFile.payload(sequence: 20, api: "https://evil.listora.example")
        let bad: [Data] = try [
            SettingsFile.tampered(good) { $0["sequence"] = 20 },
            SettingsFile.signed(newer, seed: SettingsFile.otherSeed),
            JSONSerialization.data(withJSONObject: newer),
            SettingsFile.signed(SettingsFile.payload(sequence: 20, api: "http://api.listora.example")),
            Data(),
        ]
        for file in bad {
            host.serve(file)
            #expect(await discovery.refresh()?.sequence == 12)
            #expect(discovery.apiBaseURL == URL(string: "https://api.listora.example"))
            #expect(store.load()?.file == good)
        }
    }

    @Test
    func `the next address is tried when one is down, serves a bad file, or an older one`() async throws {
        let discovery = try launch(urls: [SettingsHost.first, SettingsHost.second])
        try host.serve(SettingsFile.signed(), at: SettingsHost.second)
        #expect(await discovery.refresh()?.sequence == 12, "the first address is down")

        host.serve(Data("<html>".utf8), at: SettingsHost.first)
        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 13)), at: SettingsHost.second)
        #expect(await discovery.refresh()?.sequence == 13, "the first address serves something else")

        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 12)), at: SettingsHost.first)
        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 14)), at: SettingsHost.second)
        #expect(await discovery.refresh()?.sequence == 14, "the first address is behind")
    }

    @Test
    func `coming forward looks again after ten minutes, an unreachable server after half a minute`() async throws {
        let discovery = try launch()
        await discovery.refresh(.foreground)
        #expect(host.fetches.count == 1, "the first look, as the app starts")

        await discovery.refresh(.foreground)
        await discovery.refresh(.unreachable)
        #expect(host.fetches.count == 1, "it only just looked")
        clock.advance(31)
        await discovery.refresh(.foreground)
        #expect(host.fetches.count == 1)
        await discovery.refresh(.unreachable)
        #expect(host.fetches.count == 2)
        clock.advance(10 * 60)
        await discovery.refresh(.foreground)
        #expect(host.fetches.count == 3)
        // Check again always looks.
        await discovery.refresh(.manual)
        #expect(host.fetches.count == 4)
    }

    @Test
    func `looks that overlap share one fetch`() async throws {
        let discovery = try launch()
        try host.serve(SettingsFile.signed())
        // The first look waits on its fetch while the second is asked for.
        host.hold()
        let first = try #require(discovery.look(for: .manual))
        let second = try #require(discovery.look(for: .manual))
        #expect(first == second)
        host.release()
        await first.value
        #expect(discovery.current?.sequence == 12)
        #expect(host.fetches.count == 1)
        // Once it has ended, the next look fetches again.
        await discovery.refresh()
        #expect(host.fetches.count == 2)
    }

    @Test
    func `each file accepted is announced, a refused one is not`() async throws {
        let discovery = try launch()
        var changes = discovery.changes().makeAsyncIterator()
        try host.serve(SettingsFile.signed())
        await discovery.refresh()
        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 11)))
        await discovery.refresh()
        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 13)))
        await discovery.refresh()
        #expect(await changes.next()?.sequence == 12)
        #expect(await changes.next()?.sequence == 13)
    }

    @Test
    func `a session belongs to the server it was started with, across launches, until the server changes`()
        async throws
    {
        let discovery = try launch()
        discovery.sessionStarted()
        #expect(!discovery.sessionBelongsToServer, "no server yet, so no session of it")

        try host.serve(SettingsFile.signed())
        await discovery.refresh()
        #expect(!discovery.sessionBelongsToServer, "a session from before this server")
        discovery.sessionStarted()
        #expect(discovery.sessionBelongsToServer)
        #expect(try launch().sessionBelongsToServer)

        // The notice and the photo host may change under a session.
        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 13, media: nil, notice: "Back soon.")))
        await discovery.refresh()
        #expect(discovery.sessionBelongsToServer)

        try host.serve(SettingsFile.signed(SettingsFile.payload(sequence: 14, pool: "us-east-1_Zz9")))
        await discovery.refresh()
        #expect(!discovery.sessionBelongsToServer, "the sign-in pool changed")
        #expect(try !launch().sessionBelongsToServer)
    }
}

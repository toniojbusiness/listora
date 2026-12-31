import APIClient
import Foundation
import Testing
@testable import PackCheckFeature

/// The account's sticker size (docs/features/pack-check.md, "The sticker size"): one for the app
/// and the website, and never a size she did not choose.
@MainActor
struct StickerSizeTests {
    /// The server's setting.
    actor Server: StickerSizeService {
        private(set) var format: StickerFormat?
        private(set) var saves: [StickerFormat] = []
        private var isReachable = true

        init(_ format: StickerFormat? = nil) {
            self.format = format
        }

        func reachable(_ isReachable: Bool) {
            self.isReachable = isReachable
        }

        func set(_ format: StickerFormat) {
            self.format = format
        }

        func chosen() async throws(APIFailure) -> StickerFormat? {
            guard isReachable else { throw .networkUnavailable }
            return format
        }

        func choose(_ format: StickerFormat) async throws(APIFailure) {
            guard isReachable else { throw .networkUnavailable }
            self.format = format
            saves.append(format)
        }
    }

    private let defaults: UserDefaults

    init() throws {
        defaults = try #require(UserDefaults(suiteName: "StickerSizeTests-\(UUID().uuidString)"))
    }

    private func launch(_ server: Server) -> StickerSizeModel {
        StickerSizeModel(service: server, defaults: defaults)
    }

    @Test func `the size she chose on this device before stays hers, and goes up to be shared`() async {
        defaults.set(StickerFormat.sheet30.rawValue, forKey: StickerFormat.storageKey)
        let server = Server()
        let size = launch(server)
        #expect(size.format == .sheet30)
        await size.refresh()
        #expect(size.format == .sheet30)
        #expect(await server.format == .sheet30)
        await size.refresh()
        #expect(await server.saves == [.sheet30], "sent once")
    }

    @Test func `with none chosen anywhere nothing is sent, and stickers keep the standard size`() async {
        let server = Server()
        let size = launch(server)
        await size.refresh()
        #expect(size.format == .roll225x125)
        #expect(await server.saves.isEmpty)
    }

    @Test func `a size chosen on the website is used here, also after the app starts again`() async {
        let server = Server(.roll2125x1)
        await launch(server).refresh()
        let again = launch(server)
        #expect(again.format == .roll2125x1)
        await server.set(.sheet30)
        await again.refresh()
        #expect(again.format == .sheet30)
        #expect(await server.saves.isEmpty)
    }

    @Test func `a size chosen with no connection is used at once and sent when there is one`() async {
        let server = Server(.roll2125x1)
        let size = launch(server)
        await size.refresh()
        await server.reachable(false)
        await size.choose(.sheet30)
        #expect(size.format == .sheet30)
        await server.reachable(true)
        let again = launch(server)
        await again.refresh()
        #expect(again.format == .sheet30)
        #expect(await server.format == .sheet30)
    }

    @Test func `signing out forgets a size the server has, and keeps one it does not have yet`() async {
        let server = Server(.sheet30)
        let size = launch(server)
        await size.refresh()
        size.signedOut()
        #expect(size.format == .roll225x125)

        await server.reachable(false)
        await size.choose(.roll2125x1)
        size.signedOut()
        #expect(size.format == .roll2125x1)
    }
}

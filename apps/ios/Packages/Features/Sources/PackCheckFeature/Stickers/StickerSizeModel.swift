import APIClient
import Foundation
import ListoraAPI
import Observation

/// The account's sticker size as the server keeps it (`getStickerSettings`,
/// `replaceStickerSettings`). A protocol so the model's tests run against a fake.
protocol StickerSizeService: Sendable {
    /// The size chosen on this device, another one, or the website; nil while none was, or when
    /// it is one this build does not know.
    func chosen() async throws(APIFailure) -> StickerFormat?
    func choose(_ format: StickerFormat) async throws(APIFailure)
}

struct APIStickerSizeService: StickerSizeService {
    let client: Client

    func chosen() async throws(APIFailure) -> StickerFormat? {
        switch try await call({ try await client.getStickerSettings() }) {
        case let .ok(response):
            let settings = try body { try response.body.json }
            return settings.chosen ? settings.format.value1.flatMap { StickerFormat(rawValue: $0.rawValue) } : nil
        case let .default(statusCode, response):
            throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func choose(_ format: StickerFormat) async throws(APIFailure) {
        guard let known = Components.Schemas.KnownStickerFormat(rawValue: format.rawValue) else { return }
        switch try await call({ try await client.replaceStickerSettings(body: .json(.init(format: known))) }) {
        case .ok: return
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    private func call<Output>(_ request: () async throws -> Output) async throws(APIFailure) -> Output {
        do {
            return try await request()
        } catch {
            throw APIFailure(error)
        }
    }

    private func body<Body>(_ read: () throws -> Body) throws(APIFailure) -> Body {
        do {
            return try read()
        } catch {
            throw APIFailure(error)
        }
    }
}

/// Before the app is wired to a server (previews, tests of other things): nothing is chosen there.
struct UnavailableStickerSizes: StickerSizeService {
    func chosen() async throws(APIFailure) -> StickerFormat? {
        throw .networkUnavailable
    }

    func choose(_: StickerFormat) async throws(APIFailure) {
        throw .networkUnavailable
    }
}

/// The label size every sticker is made in (docs/features/pack-check.md, "The sticker size"): one
/// for the account, so the app and the website make the same sticker. The device keeps the last
/// one it knew, so a sticker prints and saves with no connection.
///
/// A size she chose here before the server kept one goes up the first time the server is asked,
/// unless one was chosen elsewhere since: her own choice is never set back to the standard size.
@MainActor
@Observable
public final class StickerSizeModel {
    /// Where the device's choice stands with the server's.
    private enum Standing: String {
        /// Chosen here and not on the server yet: it goes up, whatever is there.
        case unsent
        /// The server has it.
        case saved
    }

    static let standingKey = "packCheck.stickerFormat.standing"

    /// The size stickers are made in now.
    private(set) var format: StickerFormat
    private let service: any StickerSizeService
    private let defaults: UserDefaults

    init(service: any StickerSizeService, defaults: UserDefaults) {
        self.service = service
        self.defaults = defaults
        format = .chosen(in: defaults)
    }

    /// She chose a size: stickers are made in it at once, and the server is told. With no
    /// connection it is told the next time the app asks.
    func choose(_ format: StickerFormat) async {
        keep(format, .unsent)
        await send(format)
    }

    /// Follows the server: the size chosen on the website or another device is used here too.
    public func refresh() async {
        let mine = defaults.string(forKey: StickerFormat.storageKey).flatMap(StickerFormat.init(rawValue:))
        if let mine, standing == .unsent {
            await send(mine)
            return
        }
        do {
            let chosen = try await service.chosen()
            // Chosen here while the server answered: that one stands.
            guard standing != .unsent else { return }
            if let chosen {
                keep(chosen, .saved)
            } else if let mine {
                await send(mine)
            }
        } catch {
            // The device's own stays in use until the server answers.
        }
    }

    /// Forgets a size the server has: the next person's is their own.
    public func signedOut() {
        guard standing == .saved else { return }
        Self.resetLocalData(defaults: defaults)
        format = .chosen(in: defaults)
    }

    private var standing: Standing? {
        defaults.string(forKey: Self.standingKey).flatMap(Standing.init(rawValue:))
    }

    private func send(_ format: StickerFormat) async {
        do {
            try await service.choose(format)
        } catch {
            return
        }
        // Another choice made meanwhile is on its way itself.
        if self.format == format {
            keep(format, .saved)
        }
    }

    private func keep(_ format: StickerFormat, _ standing: Standing) {
        defaults.set(format.rawValue, forKey: StickerFormat.storageKey)
        defaults.set(standing.rawValue, forKey: Self.standingKey)
        if self.format != format {
            self.format = format
        }
    }

    static func resetLocalData(defaults: UserDefaults) {
        defaults.removeObject(forKey: StickerFormat.storageKey)
        defaults.removeObject(forKey: standingKey)
    }
}

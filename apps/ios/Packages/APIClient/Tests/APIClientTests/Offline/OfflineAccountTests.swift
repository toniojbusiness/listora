import Foundation
import ListoraAPI
import Synchronization
import Testing
@testable import APIClient

/// Whose the saved copies are (docs/features/offline.md): one account's, erased at sign-out and
/// when another account signs in, and never kept for nobody.
struct OfflineAccountTests {
    @Test
    func `signing out erases the copies at once`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.answerFiles.count == 1)

        world.tokens.signOut()
        #expect(world.files.isEmpty)

        // The same person signs in again with no connection: nothing of before is shown.
        world.tokens.signIn(.seller("seller-1", token: "2"))
        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }

    @Test
    func `another account signing in erases the copies and never reads them`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 4)) }
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        world.tokens.signIn(.seller("seller-2"))
        #expect(world.answerFiles.isEmpty)
        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }

    @Test
    func `a renewed token is the same account: the copies stay`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 4)) }
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        world.tokens.signIn(.seller("seller-1", token: "2"))
        world.cutConnection()
        let offline = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(offline.value == 4)
    }

    @Test
    func `a read that ends after its account signed out keeps nothing`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        let tokens = world.tokens
        // The seller signs out while the answer is on its way.
        world.answer { _ in
            tokens.signOut()
            return .answer(200, OfflineWorld.clients(toSort: 4))
        }

        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.files.isEmpty)
    }

    @Test
    func `copies left by an account that is no longer signed in are erased when the app starts`() async throws {
        let world = OfflineWorld()
        _ = try await OfflineRead.saved { try await itemsToSort(world.api()) }
        #expect(world.answerFiles.count == 1)

        // The next launch finds nobody signed in (the session ended without the app running).
        let relaunched = SavedAnswerStore(directory: world.directory)
        relaunched.follow(AccessTokenStore(storage: InMemoryAccessGrantStorage()))
        #expect(world.files.isEmpty)
    }

    @Test
    func `the copies outlive a launch for the account still signed in`() async throws {
        let world = OfflineWorld()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 4)) }
        _ = try await OfflineRead.saved { try await itemsToSort(world.api()) }

        let relaunched = OfflineWorld.relaunch(world)
        world.cutConnection()
        let offline = try await OfflineRead.saved { try await itemsToSort(relaunched) }
        #expect(offline.value == 4)
    }

    @Test
    func `with nobody signed in nothing is kept`() async throws {
        let world = OfflineWorld(signedInAs: nil)
        let api = world.api()

        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.files.isEmpty)
    }

    @Test
    func `a session that names no account keeps nothing`() async throws {
        let opaque = AccessGrant(accessToken: "opaque-token", expiresAt: .distantFuture, email: "a@listora.test")
        let world = OfflineWorld(signedInAs: opaque)
        let api = world.api()

        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.files.isEmpty)
    }

    @Test
    func `a session whose token ran out with no connection to renew it still reads its copy`() async throws {
        let clock = Mutex(Date(timeIntervalSince1970: 1_800_000_000))
        let refresher = FakeRefresher { _ throws(APIFailure) in throw .networkUnavailable }
        let world = OfflineWorld(
            signedInAs: .seller(
                "seller-1",
                expiresAt: Date(timeIntervalSince1970: 1_800_003_600),
                refreshToken: "refresh-1",
            ),
            refresher: refresher,
            now: { clock.withLock { $0 } },
        )
        let api = world.api()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 4)) }
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        // Hours later, still offline: the token is long expired and cannot be renewed.
        clock.withLock { $0 += 6 * 3600 }
        world.cutConnection()
        let offline = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(offline.value == 4)
        #expect(offline.savedAt == Date(timeIntervalSince1970: 1_800_000_000))
    }

    @Test
    func `a client that keeps no answers reads as before`() async throws {
        let world = OfflineWorld()
        let api = world.api(keeping: false)

        let read = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(read == OfflineRead.Answer(value: 0, savedAt: nil))
        #expect(world.files.isEmpty)
        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }
}

extension OfflineWorld {
    /// The app opened again: a new store over the same folder and a new client, the same session.
    static func relaunch(_ world: OfflineWorld) -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ServerStub.self]
        guard let url = URL(string: "https://\(world.host)") else { preconditionFailure("a valid test URL") }
        return APIClient(
            baseURL: url,
            accessTokens: world.tokens,
            session: URLSession(configuration: configuration),
            savedAnswers: SavedAnswerStore(directory: world.directory),
        )
    }
}

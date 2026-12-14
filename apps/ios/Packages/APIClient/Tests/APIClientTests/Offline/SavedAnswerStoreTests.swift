import Foundation
import Synchronization
import Testing
@testable import APIClient

/// Where the saved answers live and when they go (docs/features/offline.md): one account's at a
/// time, protected, out of backups, with nothing readable in a file's name.
struct SavedAnswerStoreTests {
    private let directory = FileManager.default.temporaryDirectory
        .appending(path: "saved-answer-store-\(UUID().uuidString)", directoryHint: .isDirectory)

    private func store(limits: SavedAnswerStore.Limits = .init(), now: Date = .now) -> SavedAnswerStore {
        SavedAnswerStore(directory: directory, limits: limits, now: { now })
    }

    private func answer(_ body: String, savedAt: Date = Date(timeIntervalSince1970: 1_800_000_000)) -> SavedAnswer {
        SavedAnswer(savedAt: savedAt, contentType: "application/json", body: Data(body.utf8))
    }

    private var files: [URL] {
        (FileManager.default.subpaths(atPath: directory.path) ?? [])
            .map { directory.appending(path: $0) }
            .filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
    }

    private func cleanUp() {
        try? FileManager.default.removeItem(at: directory)
    }

    @Test
    func `keeps an answer for the account it is told of, and gives it back as it was`() {
        defer { cleanUp() }
        let store = store()
        store.accountChanged(to: "issuer#seller-1")
        let saved = answer(#"{"data":[]}"#)

        store.save([("GET /v1/clients", saved)], account: "issuer#seller-1")

        #expect(store.answer(for: "GET /v1/clients", account: "issuer#seller-1") == saved)
        #expect(store.hasAnswer(for: "GET /v1/clients", account: "issuer#seller-1"))
        #expect(store.answer(for: "GET /v1/items", account: "issuer#seller-1") == nil)
    }

    @Test
    func `keeps nothing until it is told whose the answers are`() {
        defer { cleanUp() }
        let store = store()

        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-1")

        #expect(files.isEmpty)
        #expect(store.answer(for: "GET /v1/clients", account: "issuer#seller-1") == nil)
    }

    @Test
    func `keeps and answers nothing for an account other than the one signed in`() {
        defer { cleanUp() }
        let store = store()
        store.accountChanged(to: "issuer#seller-1")
        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-1")

        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-2")
        #expect(files.count == 1)
        #expect(store.answer(for: "GET /v1/clients", account: "issuer#seller-2") == nil)
    }

    @Test
    func `erases everything at sign-out and when another account signs in`() {
        defer { cleanUp() }
        let store = store()
        store.accountChanged(to: "issuer#seller-1")
        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-1")

        store.accountChanged(to: "issuer#seller-2")
        #expect(files.isEmpty)
        #expect(store.answer(for: "GET /v1/clients", account: "issuer#seller-1") == nil)

        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-2")
        store.accountChanged(to: nil)
        #expect((FileManager.default.subpaths(atPath: directory.path) ?? []).isEmpty)
    }

    @Test
    func `the same account opening the app again finds its answers`() {
        defer { cleanUp() }
        let first = store()
        first.accountChanged(to: "issuer#seller-1")
        first.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-1")

        let relaunched = store()
        relaunched.accountChanged(to: "issuer#seller-1")
        #expect(relaunched.answer(for: "GET /v1/clients", account: "issuer#seller-1") == answer("{}"))
    }

    @Test
    func `no name, email, or request is readable in a file's path`() {
        defer { cleanUp() }
        let store = store()
        store.accountChanged(to: "listora-dev-auth#jane.roe@listora.test")
        store.save(
            [("GET https://api.listora.test /v1/clients/0198a7c2/statements", answer("{}"))],
            account: "listora-dev-auth#jane.roe@listora.test",
        )

        let paths = FileManager.default.subpaths(atPath: directory.path) ?? []
        #expect(paths.count == 2)
        for path in paths {
            let names = path.split(separator: "/")
            #expect(names.allSatisfy { $0.count == 64 && $0.allSatisfy(\.isHexDigit) })
        }
    }

    @Test
    func `every file is protected while the device is locked, and the folder stays out of backups`() throws {
        defer { cleanUp() }
        #expect(SavedAnswerStore.writingOptions.contains(.completeFileProtection))
        #expect(SavedAnswerStore.writingOptions.contains(.atomic))
        let store = store()
        store.accountChanged(to: "issuer#seller-1")
        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-1")

        let values = try directory.resourceValues(forKeys: [.isExcludedFromBackupKey])
        #expect(values.isExcludedFromBackup == true)
        #expect(SavedAnswerStore.defaultDirectory().path.contains("Application Support/Offline/SavedAnswers"))
    }

    @Test
    func `a file that is not an answer is removed, not shown`() throws {
        defer { cleanUp() }
        let store = store()
        store.accountChanged(to: "issuer#seller-1")
        store.save([("GET /v1/clients", answer("{}"))], account: "issuer#seller-1")
        let file = try #require(files.first)
        try Data("not a saved answer".utf8).write(to: file)

        #expect(store.answer(for: "GET /v1/clients", account: "issuer#seller-1") == nil)
        #expect(files.isEmpty)
    }

    @Test
    func `an answer the server says is gone is removed`() {
        defer { cleanUp() }
        let store = store()
        store.accountChanged(to: "issuer#seller-1")
        store.save([("GET /v1/items/1", answer("{}"))], account: "issuer#seller-1")

        store.remove("GET /v1/items/1", account: "issuer#seller-1")

        #expect(files.isEmpty)
    }

    @Test
    func `an answer too large to be a list or a screen is not kept`() {
        defer { cleanUp() }
        let store = store(limits: .init(maxAnswerBytes: 8))
        store.accountChanged(to: "issuer#seller-1")

        store.save(
            [("GET /small", answer("{}")), ("GET /large", answer(String(repeating: "x", count: 9)))],
            account: "issuer#seller-1",
        )

        #expect(store.hasAnswer(for: "GET /small", account: "issuer#seller-1"))
        #expect(!store.hasAnswer(for: "GET /large", account: "issuer#seller-1"))
    }

    /// Sets when `file` was last written, as if it had been saved then.
    private func age(_ file: URL, to date: Date) throws {
        try FileManager.default.setAttributes([.modificationDate: date], ofItemAtPath: file.path)
    }

    @Test
    func `answers nobody saved again in two months are removed`() throws {
        defer { cleanUp() }
        let now = Date()
        let first = store(now: now)
        first.accountChanged(to: "issuer#seller-1")
        first.save([("GET /old", answer("{}"))], account: "issuer#seller-1")
        try age(#require(files.first), to: now.addingTimeInterval(-61 * 24 * 3600))

        // The next launch's first save looks at what is kept.
        let relaunched = store(now: now)
        relaunched.accountChanged(to: "issuer#seller-1")
        relaunched.save([("GET /new", answer("{}"))], account: "issuer#seller-1")

        #expect(!relaunched.hasAnswer(for: "GET /old", account: "issuer#seller-1"))
        #expect(relaunched.hasAnswer(for: "GET /new", account: "issuer#seller-1"))
    }

    @Test
    func `past the size limit the oldest answers go first`() throws {
        defer { cleanUp() }
        let now = Date()
        let body = String(repeating: "x", count: 4000)
        let first = store(now: now)
        first.accountChanged(to: "issuer#seller-1")
        first.save([("GET /oldest", answer(body))], account: "issuer#seller-1")
        let oldest = try #require(files.first)
        try age(oldest, to: now.addingTimeInterval(-3 * 24 * 3600))
        first.save([("GET /older", answer(body))], account: "issuer#seller-1")
        let older = try #require(files.first { $0.lastPathComponent != oldest.lastPathComponent })
        try age(older, to: now.addingTimeInterval(-24 * 3600))

        // Room for two such answers, not three.
        let relaunched = store(limits: .init(maxBytes: 9000), now: now)
        relaunched.accountChanged(to: "issuer#seller-1")
        relaunched.save([("GET /newest", answer(body))], account: "issuer#seller-1")

        #expect(!relaunched.hasAnswer(for: "GET /oldest", account: "issuer#seller-1"))
        #expect(relaunched.hasAnswer(for: "GET /older", account: "issuer#seller-1"))
        #expect(relaunched.hasAnswer(for: "GET /newest", account: "issuer#seller-1"))
    }
}

/// The session's account, and being told when it changes (`AccessTokenProvider.account`).
struct AccessTokenAccountTests {
    @Test
    func `the account is the session's identity, and nil signed out`() {
        let tokens = AccessTokenStore(storage: InMemoryAccessGrantStorage(.seller("seller-1")))
        #expect(tokens.account == "listora-test#seller-1")

        tokens.signOut()
        #expect(tokens.account == nil)
    }

    @Test
    func `a change of account is told at once; a renewed token is not a change`() {
        let tokens = AccessTokenStore(storage: InMemoryAccessGrantStorage(.seller("seller-1")))
        let heard = Mutex<[String?]>([])
        tokens.onAccountChange { account in heard.withLock { $0.append(account) } }

        tokens.signIn(.seller("seller-1", token: "2"))
        #expect(heard.withLock { $0 } == [])
        tokens.signIn(.seller("seller-2"))
        #expect(heard.withLock { $0 } == ["listora-test#seller-2"])
        tokens.signOut()
        #expect(heard.withLock { $0 } == ["listora-test#seller-2", nil])
    }

    @Test
    func `a rejected token ends the session and is told as a sign-out`() async {
        let grant = AccessGrant.seller("seller-1")
        let tokens = AccessTokenStore(storage: InMemoryAccessGrantStorage(grant))
        let heard = Mutex<[String?]>([])
        tokens.onAccountChange { account in heard.withLock { $0.append(account) } }

        await tokens.reject(grant.accessToken)

        #expect(heard.withLock { $0 } == [nil])
    }

    @Test
    func `a provider that names no account has none`() {
        struct Plain: AccessTokenProvider {
            func accessToken() async -> String? {
                "token"
            }

            func reject(_: String) async {}
        }
        #expect(Plain().account == nil)
    }
}

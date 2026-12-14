import Foundation
import ListoraAPI
import Synchronization
import Testing
@testable import APIClient

/// A read that opted in (docs/features/offline.md), through the generated client and
/// URLSession, against a server whose connection the test cuts.
struct OfflineReadTests {
    @Test
    func `with no connection a read shows the last copy and says when it was saved`() async throws {
        let saved = Date(timeIntervalSince1970: 1_800_000_000)
        let world = OfflineWorld(now: { saved })
        let api = world.api()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 4)) }

        let online = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(online == OfflineRead.Answer(value: 4, savedAt: nil))

        world.cutConnection()
        let offline = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(offline == OfflineRead.Answer(value: 4, savedAt: saved))
    }

    @Test
    func `back online the read is the server's again, and the copy is the newer answer`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 4)) }
        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        world.cutConnection()
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        world.restoreConnection()
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 1)) }
        let online = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(online.value == 1)
        #expect(online.savedAt == nil)

        world.cutConnection()
        let offline = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(offline.value == 1)
        #expect(offline.savedAt != nil)
    }

    @Test
    func `a read that did not opt in is neither kept nor answered from the device`() async throws {
        let world = OfflineWorld()
        let api = world.api()

        #expect(try await itemsToSort(api) == 0)
        #expect(world.answerFiles.isEmpty)

        // Another read of the same thing did opt in: its copy is not for the one that did not.
        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) { try await itemsToSort(api) }
    }

    @Test
    func `with no connection and no copy the read fails as it always did`() async {
        let world = OfflineWorld()
        let api = world.api()
        world.cutConnection()

        await #expect(throws: APIFailure.networkUnavailable) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }

    @Test
    func `the server's own refusal is the answer, never the copy`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        world.answer { _ in
            .answer(500, OfflineWorld.failure(code: "internal", message: "Listora had a problem."))
        }
        let failure = await #expect(throws: APIFailure.self) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
        #expect(failure?.statusCode == 500)
        #expect(failure?.message == "Listora had a problem.")
    }

    @Test
    func `what the server says is gone is no longer kept`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.answerFiles.count == 1)

        world.answer { _ in
            .answer(404, OfflineWorld.failure(code: "not_found", message: "Not here."))
        }
        _ = try? await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.answerFiles.isEmpty)

        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }

    @Test
    func `a copy this version of the app cannot read is not shown`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        // An answer the server sent that the contract does not know: kept as it came.
        world.answer { _ in .answer(200, #"{"data":"not a list"}"#) }
        _ = try? await OfflineRead.saved { try await itemsToSort(api) }

        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }

    // MARK: A read of several requests

    /// Walks the item list's pages from the first, as the lists that read every page do, and
    /// answers the cursors it passed.
    private func walk(_ api: APIClient) async throws(APIFailure) -> [String] {
        var cursors: [String] = []
        var cursor: String?
        repeat {
            do {
                let page = try await api.client.listItems(query: .init(cursor: cursor)).ok.body.json
                cursor = page.nextCursor
            } catch {
                throw APIFailure(error)
            }
            if let cursor {
                cursors.append(cursor)
            }
        } while cursor != nil
        return cursors
    }

    /// A server whose item list is three pages: the first page's cursor is `first`.
    private func pages(first: String) -> @Sendable (URLRequest) -> ServerStub.Reply {
        { request in
            let cursor = URLComponents(url: request.url ?? URL(filePath: "/"), resolvingAgainstBaseURL: false)?
                .queryItems?.first { $0.name == "cursor" }?.value
            switch cursor {
            case nil: return .answer(200, #"{"data":[],"nextCursor":"\#(first)"}"#)
            case first: return .answer(200, #"{"data":[],"nextCursor":"\#(first)-2"}"#)
            default: return .answer(200, #"{"data":[]}"#)
            }
        }
    }

    @Test
    func `a read of several pages is kept and answered as a whole`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        world.answer(pages(first: "a"))
        let online = try await OfflineRead.saved { try await walk(api) }
        #expect(online.value == ["a", "a-2"])

        world.cutConnection()
        let offline = try await OfflineRead.saved { try await walk(api) }
        #expect(offline.value == ["a", "a-2"])
        #expect(offline.savedAt != nil)
    }

    @Test
    func `a read cut off midway shows the last whole copy, never some pages of now beside old ones`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        world.answer(pages(first: "a"))
        _ = try await OfflineRead.saved { try await walk(api) }

        // The list changed, so its first page now leads elsewhere; the connection drops after it.
        let next = pages(first: "b")
        world.answer { request in
            request.url?.query()?.contains("cursor") == true ? .unreachable(.networkConnectionLost) : next(request)
        }
        let cutOff = try await OfflineRead.saved { try await walk(api) }
        #expect(cutOff.value == ["a", "a-2"])
        #expect(cutOff.savedAt != nil)

        // And the half-read answers were not kept: the copy is still the last whole one.
        world.cutConnection()
        let offline = try await OfflineRead.saved { try await walk(api) }
        #expect(offline.value == ["a", "a-2"])
    }

    @Test
    func `the copy's age is its oldest part`() async throws {
        let clock = Mutex(Date(timeIntervalSince1970: 1_800_000_000))
        let world = OfflineWorld(now: { clock.withLock { $0 } })
        let api = world.api()
        world.answer(pages(first: "a"))
        // The first page is saved again later on its own; the later pages keep their age.
        _ = try await OfflineRead.saved { try await walk(api) }
        clock.withLock { $0 += 3600 }
        _ = try await OfflineRead.saved {
            do {
                return try await api.client.listItems(query: .init()).ok.body.json.nextCursor
            } catch {
                throw APIFailure(error)
            }
        }

        world.cutConnection()
        let offline = try await OfflineRead.saved { try await walk(api) }
        #expect(offline.savedAt == Date(timeIntervalSince1970: 1_800_000_000))
    }

    // MARK: Only reads

    @Test
    func `a change is never kept, and with no connection it fails as it always did`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        world.answer { _ in .answer(204, "") }
        let delete: @Sendable () async throws -> Void = {
            do {
                _ = try await api.client.deleteExpense(path: .init(expenseId: "0198a7c2-0000-7000-8000-000000000001"))
                    .noContent
            } catch {
                throw APIFailure(error)
            }
        }

        _ = try await OfflineRead.saved(delete)
        #expect(world.answerFiles.isEmpty)

        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) { try await OfflineRead.saved(delete) }
        world.restoreConnection()
        // Not sent a second time by the run that looks for a copy.
        #expect(world.requests.withLock { $0.filter { $0.hasPrefix("DELETE") }.count } == 1)
    }

    @Test
    func `a canceled read is not answered from the device`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        world.answer { _ in .unreachable(.cancelled) }

        await #expect(throws: APIFailure.self) {
            try await OfflineRead.saved { try await itemsToSort(api) }
        }
    }

    // MARK: A weak connection

    @Test
    func `on a connection too weak to answer, the copy stands in after a short wait`() async throws {
        let world = OfflineWorld()
        let api = world.api(patience: .milliseconds(200))
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 7)) }
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        world.answer { _ in .silence }
        let started = ContinuousClock.now
        let read = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(read.value == 7)
        #expect(read.savedAt != nil)
        #expect(ContinuousClock.now - started < .seconds(20))
    }

    @Test
    func `a slow answer inside the wait is the server's, not the copy`() async throws {
        let world = OfflineWorld()
        let api = world.api(patience: .seconds(30))
        world.answer { _ in .answer(200, OfflineWorld.clients(toSort: 7)) }
        _ = try await OfflineRead.saved { try await itemsToSort(api) }

        world.answer { _ in
            Thread.sleep(forTimeInterval: 0.3)
            return .answer(200, OfflineWorld.clients(toSort: 8))
        }
        let read = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(read == OfflineRead.Answer(value: 8, savedAt: nil))
    }
}

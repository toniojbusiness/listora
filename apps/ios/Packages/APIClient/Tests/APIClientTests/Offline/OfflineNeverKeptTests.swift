import Foundation
import ListoraAPI
import Testing
@testable import APIClient

/// The reads that are never kept (docs/features/offline.md): opting a screen in cannot pick them
/// up, because the client refuses them by name whatever read asks.
struct OfflineNeverKeptTests {
    @Test
    func `a client's signed agreement is never kept, even by a read that opted in`() async throws {
        let world = OfflineWorld()
        let api = world.api()
        let page = #"{"id":"page-1","contentType":"image/jpeg","byteSize":3,"sha256":""#
            + String(repeating: "0", count: 64) + #"","dataBase64":"AAAA"}"#
        world.answer { request in
            switch request.url?.path() {
            case "/v1/clients/client-1/agreement": .answer(200, #"{"pages":[]}"#)
            case "/v1/clients/client-1/agreement/pages/page-1": .answer(200, page)
            default: .answer(200, OfflineWorld.clients(toSort: 0))
            }
        }

        // A read that opted in and asks for the agreement and one of its pages: the server
        // answers both, and nothing of either is written to the device.
        _ = try await OfflineRead.saved {
            _ = try await api.client.getClientAgreement(path: .init(clientId: "client-1"))
            _ = try await api.client.getClientAgreementPage(
                path: .init(clientId: "client-1", agreementPageId: "page-1"),
            )
        }
        #expect(world.requests.withLock { $0 } == [
            "GET /v1/clients/client-1/agreement",
            "GET /v1/clients/client-1/agreement/pages/page-1",
        ])
        #expect(world.answerFiles.isEmpty)

        // With no connection nothing answers for them, beside a read that does have its copy.
        _ = try await OfflineRead.saved { try await itemsToSort(api) }
        #expect(world.answerFiles.count == 1)
        world.cutConnection()
        await #expect(throws: APIFailure.networkUnavailable) {
            _ = try await OfflineRead.saved {
                _ = try await itemsToSort(api)
                _ = try await api.client.getClientAgreement(path: .init(clientId: "client-1"))
            }
        }
        #expect(world.answerFiles.count == 1)
    }

    @Test
    func `backups and the spreadsheets Reports exports are never kept either`() {
        #expect(SavedAnswersMiddleware.neverKept.isSuperset(of: [
            "getClientAgreement", "getClientAgreementPage",
            "getSmallBackup", "getFullBackup",
            "exportSales", "exportInventory", "exportExpenses",
        ]))
    }
}

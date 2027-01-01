import APIClient
import Core
import Foundation
import Testing
@testable import ClientsFeature

private let stamp = "2026-12-01T12:00:00Z"

/// An invented client as the server answers one.
private func client(_ id: String, number: Int, name: String, letters: String, items: Int) -> String {
    """
    {"id":"\(id)","number":\(number),"name":"\(name)","codeLetters":"\(letters)","color":"coral",\
    "updateCadence":"weekly","phone":"555-0100","itemCount":\(items),"nextCode":"\(letters)003",\
    "createdAt":"\(stamp)","updatedAt":"\(stamp)"}
    """
}

/// An invented item of Jane's with its code, as the server lists one.
private func item(_ number: Int) -> String {
    let code = "JR00\(number)"
    return """
    {"id":"item-\(number)","sku":"AJ-00000\(number)","status":"ready","title":"Invented coat \(number)",\
    "listPrice":{"amountCents":4500,"currency":"USD"},"listings":[],"ownership":"client",\
    "client":{"id":"client-jane","number":1,"name":"Jane Roe","codeLetters":"JR","color":"coral"},\
    "clientCode":"\(code)","createdAt":"\(stamp)","updatedAt":"\(stamp)"}
    """
}

/// The clients and their items with no connection (docs/features/offline.md): the side list's
/// clients and a client's whole list show from what was read last, with when it was saved.
@MainActor
struct OfflineClientsTests {
    private let server = OfflineServer()

    private var service: APIClientsService {
        APIClientsService(client: server.api.client)
    }

    private func serve() {
        let jane = client("client-jane", number: 1, name: "Jane Roe", letters: "JR", items: 3)
        server.answer("/v1/clients", json: #"{"data":[\#(jane)],"unsortedItemCount":2,"ownItemCount":5}"#)
        // Jane's items come in two pages.
        server.answer("/v1/items", json: #"{"data":[\#(item(1)),\#(item(2))],"nextCursor":"next"}"#)
        server.answer("/v1/items", cursor: "next", json: #"{"data":[\#(item(3))]}"#)
    }

    @Test
    func `the clients show from the saved copy, and the side list has its rows with no connection`() async throws {
        serve()
        let online = ClientDirectoryModel(service: service)
        await online.refresh()
        #expect(online.clients.map(\.name) == ["Jane Roe"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = ClientDirectoryModel(service: service)
        await offline.refresh()
        #expect(offline.phase == .loaded)
        #expect(offline.hasLoaded)
        #expect(offline.clients.map(\.name) == ["Jane Roe"])
        #expect(offline.clients.first?.phone == "555-0100")
        #expect(offline.unsortedItemCount == 2)
        #expect(offline.entries.count == 4)
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.refresh()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a client's whole list, every page of it, shows from the saved copy`() async {
        serve()
        let online = ClientItemsModel(filter: .client("client-jane"), service: service)
        await online.load()
        #expect(online.items.map(\.code) == ["JR001", "JR002", "JR003"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = ClientItemsModel(filter: .client("client-jane"), service: service)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.items.map(\.code) == ["JR001", "JR002", "JR003"])
        #expect(offline.savedCopy != nil)
    }

    @Test
    func `a list whose read was cut off midway shows the last whole copy, not half of the new one`() async {
        serve()
        let model = ClientItemsModel(filter: .client("client-jane"), service: service)
        await model.load()

        // The first page changed and leads elsewhere now; the second never arrives.
        server.answer("/v1/items", json: #"{"data":[\#(item(2))],"nextCursor":"other"}"#)
        await model.load()

        // The page asked for is not there, which is the server's answer, not a lost connection.
        #expect(model.phase == .failed(message: "Not found."))
        #expect(model.items.map(\.code) == ["JR001", "JR002", "JR003"])

        server.cutConnection()
        let offline = ClientItemsModel(filter: .client("client-jane"), service: service)
        await offline.load()
        #expect(offline.items.map(\.code) == ["JR001", "JR002", "JR003"])
    }

    @Test
    func `with no connection and nothing saved the clients say they cannot be reached, as before`() async {
        serve()
        server.cutConnection()
        let model = ClientDirectoryModel(service: service)

        await model.refresh()

        #expect(!model.hasLoaded)
        #expect(model.savedCopy == nil)
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }

    @Test
    func `signing out erases the saved clients: the next person sees none of them`() async {
        serve()
        let model = ClientDirectoryModel(service: service)
        await model.refresh()

        server.tokens.signOut()
        server.tokens.signIn(OfflineServer.session(of: "seller-2"))
        server.cutConnection()
        let next = ClientDirectoryModel(service: service)
        await next.refresh()

        #expect(next.clients.isEmpty)
        #expect(!next.hasLoaded)
    }
}

import APIClient
import Core
import Foundation
import Testing
@testable import PickupsFeature

/// The pickups with no connection (docs/features/offline.md): the clock shows from what was read
/// last, with when it was saved, and a new pickup is not offered from a saved copy.
@MainActor
struct OfflinePickupsTests {
    private let server = OfflineServer()

    private var service: APIPickupsService {
        APIPickupsService(client: server.api.client)
    }

    private func serve() throws {
        try server.answer("/v1/pickup-clock", with: clock(pickups: [pickupObject()], giveBack: [itemObject()]))
        try server.answer("/v1/pickup-clock/pickups/pickup-1", with: decode(PickupDetail.self, [
            "today": "2027-03-01",
            "pickup": pickupObject(),
            "items": [itemObject()],
        ]))
        server.answer("/v1/clients", json: #"{"data":[],"unsortedItemCount":0,"ownItemCount":0}"#)
    }

    @Test
    func `the clock shows from the saved copy, and the server's again once it is back`() async throws {
        try serve()
        let online = PickupClockModel(clientID: nil, service: service)
        await online.load()
        #expect(online.giveBack.map(\.code) == ["JR001"])
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = PickupClockModel(clientID: nil, service: service)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.pickups.count == 1)
        #expect(offline.giveBack.map(\.code) == ["JR001"])
        let saved = try #require(offline.savedCopy)
        #expect(saved.lastUpdated().hasPrefix("Last updated today at "))

        server.restoreConnection()
        await offline.load()
        #expect(offline.savedCopy == nil)
    }

    @Test
    func `a pickup opened before shows from the saved copy`() async throws {
        try serve()
        let online = PickupDetailModel(pickupID: "pickup-1", clientID: "client-1", service: service)
        await online.load()
        #expect(online.savedCopy == nil)

        server.cutConnection()
        let offline = PickupDetailModel(pickupID: "pickup-1", clientID: "client-1", service: service)
        await offline.load()
        #expect(offline.phase == .loaded)
        #expect(offline.items.map(\.code) == ["JR001"])
        #expect(offline.savedCopy != nil)
    }

    @Test
    func `giving an item back with no connection is not sent, and says Listora cannot be reached`() async throws {
        try serve()
        let model = PickupClockModel(clientID: nil, service: service)
        await model.load()
        server.cutConnection()
        let item = try #require(model.giveBack.first)

        await model.returnItem(item)

        #expect(model.returns.failureMessage == "Can't reach Listora. Check that you are online.")
        // The list is still there, now from the saved copy.
        #expect(model.giveBack.map(\.code) == ["JR001"])
        #expect(model.savedCopy != nil)
    }

    @Test
    func `with no connection and nothing saved the pickups say they cannot be reached, as before`() async throws {
        try serve()
        server.cutConnection()
        let model = PickupClockModel(clientID: nil, service: service)

        await model.load()

        #expect(model.savedCopy == nil)
        #expect(model.phase == .failed(message: "Can't reach Listora. Check that you are online."))
    }
}

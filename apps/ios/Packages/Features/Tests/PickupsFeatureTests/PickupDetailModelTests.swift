import APIClient
import Foundation
import Testing
@testable import PickupsFeature

/// One pickup's model: its items in two groups, giving one back early, moving the day, and
/// deleting a pickup nothing came in.
@MainActor
struct PickupDetailModelTests {
    private func model(_ service: FakePickupsService) -> PickupDetailModel {
        PickupDetailModel(
            pickupID: "pickup-1",
            clientID: "client-1",
            service: service,
            now: { fixtureNow },
            timeZone: { newYork },
            newKey: { "key-1" },
        )
    }

    private func detail(items: [[String: Any]]) throws -> PickupDetail {
        try decode(PickupDetail.self, ["today": "2027-03-01", "pickup": pickupObject(), "items": items])
    }

    private func mixed() throws -> PickupDetail {
        try detail(items: [
            itemObject(),
            itemObject(id: "item-2", code: "JR002", overrides: ["state": "to_list", "status": "ready", "liveOn": []]),
            itemObject(id: "item-3", code: "JR003", overrides: [
                "state": "sold", "status": "sold", "stage": "done", "daysLeftLabel": "Sold", "liveOn": [],
            ]),
        ])
    }

    @Test
    func `it shows the pickup and its items: still with the seller, then sold or returned`() async throws {
        let service = try FakePickupsService(details: [.success(mixed())])
        let model = model(service)
        await model.load()
        #expect(model.phase == .loaded)
        #expect(service.calls == [.pickup(id: "pickup-1", timeZone: "America/New_York")])
        #expect(model.pickup?.id == "pickup-1")
        #expect(model.itemsOut.map(\.code) == ["JR001", "JR002"])
        #expect(model.itemsDone.map(\.code) == ["JR003"])
    }

    @Test
    func `a first load that fails says why, and a later one keeps the pickup`() async throws {
        let failing = model(FakePickupsService())
        await failing.load()
        #expect(failing.phase == .failed(message: "Can't reach Listora. Check that you are online."))

        let model = try model(FakePickupsService(details: [.success(mixed())]))
        await model.load()
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.items.count == 3)
    }

    @Test
    func `an item can be given back from its pickup, which is then read again`() async throws {
        let service = try FakePickupsService(
            details: [.success(mixed()), .success(mixed())],
            returns: [.success(returnResult())],
        )
        let model = model(service)
        await model.load()
        try await model.returnItem(#require(model.itemsOut.first))
        #expect(service.calls == [
            .pickup(id: "pickup-1", timeZone: "America/New_York"),
            .returnItem(id: "item-1", timeZone: "America/New_York", key: "key-1"),
            .pickup(id: "pickup-1", timeZone: "America/New_York"),
        ])
        #expect(model.returns.last?.title == "JR001 returned")

        await model.undoLastReturn()
        #expect(model.returns.last == nil)
        #expect(service.calls.contains(.undoReturn(itemID: "item-1")))
    }

    @Test
    func `the day can be moved, and a refusal says why`() async throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let day = try #require(calendar.date(from: DateComponents(year: 2026, month: 11, day: 30, hour: 10)))
        let service = try FakePickupsService(
            details: [.success(mixed()), .success(mixed())],
            writes: [.success(()), .failure(refusal(422, "That day is not a calendar day."))],
        )
        let model = model(service)
        await model.load()

        #expect(await model.changeDay(to: day))
        #expect(service.calls.contains(.changeDay(pickupID: "pickup-1", clientID: "client-1", day: "2026-11-30")))
        #expect(model.changeError == nil)

        #expect(await !model.changeDay(to: day))
        #expect(model.changeError == "That day is not a calendar day.")
        #expect(!model.isSaving)
    }

    @Test
    func `a pickup is deleted only when the server lets it go`() async {
        let service = FakePickupsService(writes: [
            .failure(refusal(409, "2 items came in this pickup. Move them to another pickup first.")),
            .success(()),
        ])
        let model = model(service)
        #expect(await !model.delete())
        #expect(model.changeError == "2 items came in this pickup. Move them to another pickup first.")
        #expect(await model.delete())
        #expect(service.calls == [
            .deletePickup(id: "pickup-1", clientID: "client-1"),
            .deletePickup(id: "pickup-1", clientID: "client-1"),
        ])
    }
}

import APIClient
import Core
import Foundation
import Testing
@testable import PickupsFeature

/// The clock's model: loading on the device's own day, the lists, giving an item back and
/// undoing it, a new pickup, and the Settings row's line.
@MainActor
struct PickupClockModelTests {
    private func model(
        _ service: FakePickupsService,
        clientID: String? = "client-1",
        summary: PickupsSummary? = nil,
        signedIn: Bool = true,
    ) -> PickupClockModel {
        var keys = 0
        return PickupClockModel(
            clientID: clientID,
            service: service,
            summary: summary,
            isSignedIn: { signedIn },
            now: { fixtureNow },
            timeZone: { newYork },
            newKey: {
                keys += 1
                return "key-\(keys)"
            },
        )
    }

    private func busyClock() throws -> PickupClock {
        try clock(
            pickups: [
                pickupObject(),
                pickupObject(id: "pickup-0", overrides: ["open": false], tally: ["items": 2, "sold": 2, "out": 0]),
            ],
            headsUp: [itemObject(id: "item-3", code: "JR003", overrides: ["stage": "heads_up"])],
            giveBack: [itemObject(), itemObject(id: "item-2", code: "JR002", overrides: ["liveOn": []])],
        )
    }

    @Test
    func `it reads one client's clock on this device's day, and sorts the pickups`() async throws {
        let service = try FakePickupsService(clocks: [.success(busyClock())])
        let model = model(service)
        #expect(model.phase == .loading)

        await model.load()

        #expect(model.phase == .loaded)
        #expect(service.calls == [.clock(clientID: "client-1", timeZone: "America/New_York")])
        #expect(model.openPickups.map(\.id) == ["pickup-1"])
        #expect(model.finishedPickups.map(\.id) == ["pickup-0"])
        #expect(model.giveBack.map(\.code) == ["JR001", "JR002"])
        #expect(model.headsUp.map(\.code) == ["JR003"])
        #expect(model.stillListed.isEmpty)
        #expect(!model.isEmpty)
    }

    @Test
    func `signed out, it asks the server for nothing`() async {
        let service = FakePickupsService()
        let model = model(service, signedIn: false)
        await model.load()
        await model.loadClients()
        #expect(model.phase == .signedOut)
        #expect(service.calls.isEmpty)
    }

    @Test
    func `a first load that fails says why, and a later one that fails keeps the lists`() async throws {
        let failing = model(FakePickupsService())
        await failing.load()
        #expect(failing.phase == .failed(message: "Can't reach Listora. Check that you are online."))

        let service = try FakePickupsService(clocks: [.success(busyClock())])
        let model = model(service)
        await model.load()
        await model.load()
        #expect(model.phase == .loaded)
        #expect(model.giveBack.count == 2)
    }

    @Test
    func `a session the server no longer accepts shows as signed out, with nothing kept`() async throws {
        let expired = APIFailure(statusCode: 401, code: "unauthenticated", message: "Sign in again.", retryable: false)
        let service = try FakePickupsService(clocks: [.success(busyClock()), .failure(expired)])
        let model = model(service)
        await model.load()
        await model.load()
        #expect(model.phase == .signedOut)
        #expect(model.pickups.isEmpty)
        #expect(model.giveBack.isEmpty)
    }

    @Test
    func `giving an item back says what happened to its listing, and reads the lists again`() async throws {
        let after = try clock(pickups: [pickupObject()], giveBack: [itemObject(id: "item-2", code: "JR002")])
        let service = try FakePickupsService(
            clocks: [.success(busyClock()), .success(after)],
            returns: [.success(returnResult(listings: [
                returnListing(outcome: "ending", message: "Listora is taking its Poshmark listing down."),
            ]))],
        )
        let model = model(service)
        await model.load()
        let coat = try #require(model.giveBack.first)

        await model.returnItem(coat)

        #expect(service.calls == [
            .clock(clientID: "client-1", timeZone: "America/New_York"),
            .returnItem(id: "item-1", timeZone: "America/New_York", key: "key-1"),
            .clock(clientID: "client-1", timeZone: "America/New_York"),
        ])
        #expect(try model.returns.last == ReturnOutcome(item: coat, result: returnResult(listings: [
            returnListing(outcome: "ending", message: "Listora is taking its Poshmark listing down."),
        ])))
        #expect(model.returns.last?.title == "JR001 returned")
        #expect(model.returns.last?.message == "Listora is taking its Poshmark listing down.")
        #expect(model.returns.last?.needsSeller == false)
        #expect(model.returns.busyItemID == nil)
        #expect(model.giveBack.map(\.code) == ["JR002"])
    }

    @Test
    func `a listing left up needs the seller, and an item with no listing says so`() throws {
        let coat = try PickupItemContent(decode(ClockItem.self, itemObject()))
        let leftUp = try ReturnOutcome(item: coat, result: returnResult(listings: [
            returnListing(outcome: "ending", message: "Listora is taking its eBay listing down.", marketplace: "ebay"),
            returnListing(outcome: "left_up", message: "Your Depop account is read only.", marketplace: "depop"),
        ]))
        #expect(leftUp.needsSeller)
        #expect(leftUp.message == "Listora is taking its eBay listing down. Your Depop account is read only.")
        // An outcome added after this build is not taken for a listing that is coming down.
        let unknown = try ReturnOutcome(item: coat, result: returnResult(listings: [
            returnListing(outcome: "paused", message: "Its listing is paused."),
        ]))
        #expect(unknown.needsSeller)
        let none = try ReturnOutcome(item: coat, result: returnResult())
        #expect(!none.needsSeller)
        #expect(none.message == "It had no live listing to take down.")
    }

    @Test
    func `a return that got no answer is sent again under the same key, and a refused one is not`() async throws {
        let service = try FakePickupsService(
            clocks: [.success(busyClock()), .success(busyClock()), .success(busyClock()), .success(busyClock())],
            returns: [
                .failure(.networkUnavailable),
                .failure(refusal(409, "JR001 sold, so there is nothing to give back.")),
                .success(returnResult()),
            ],
        )
        let model = model(service)
        await model.load()
        let coat = try #require(model.giveBack.first)

        await model.returnItem(coat)
        #expect(model.returns.failureMessage == "Can't reach Listora. Check that you are online.")
        #expect(model.returns.last == nil)
        await model.returnItem(coat)
        #expect(model.returns.failureMessage == "JR001 sold, so there is nothing to give back.")
        await model.returnItem(coat)
        #expect(model.returns.failureMessage == nil)

        let keys = service.calls.compactMap { call -> String? in
            if case let .returnItem(_, _, key) = call {
                key
            } else {
                nil
            }
        }
        #expect(keys == ["key-1", "key-1", "key-2"])
    }

    @Test
    func `undo takes the latest return back and reads the lists again`() async throws {
        let service = try FakePickupsService(
            clocks: [.success(busyClock()), .success(busyClock()), .success(busyClock())],
            returns: [.success(returnResult())],
        )
        let model = model(service)
        await model.load()
        try await model.returnItem(#require(model.giveBack.first))

        await model.undoLastReturn()

        #expect(model.returns.last == nil)
        #expect(service.calls.suffix(2) == [
            .undoReturn(itemID: "item-1"),
            .clock(clientID: "client-1", timeZone: "America/New_York"),
        ])
    }

    @Test
    func `an undo that fails keeps the return on screen and says why`() async throws {
        let service = try FakePickupsService(
            clocks: [.success(busyClock()), .success(busyClock()), .success(busyClock())],
            returns: [.success(returnResult())],
            writes: [.failure(.networkUnavailable)],
        )
        let model = model(service)
        await model.load()
        try await model.returnItem(#require(model.giveBack.first))
        await model.undoLastReturn()
        #expect(model.returns.last != nil)
        #expect(model.returns.failureMessage == "Can't reach Listora. Check that you are online.")
        model.returns.dismiss()
        #expect(model.returns.last == nil)
    }

    @Test
    func `a new pickup is saved for the day picked on this device, then the clock is read again`() async throws {
        let service = try FakePickupsService(clocks: [.success(clock()), .success(clock(pickups: [pickupObject()]))])
        let model = model(service)
        await model.load()
        #expect(model.isEmpty)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let day = try #require(calendar.date(from: DateComponents(year: 2027, month: 3, day: 1, hour: 9)))

        let saved = await model.createPickup(clientID: "client-1", day: day)

        #expect(saved)
        #expect(service.calls.contains(.createPickup(clientID: "client-1", day: "2027-03-01", key: "key-1")))
        #expect(model.pickups.map(\.id) == ["pickup-1"])
        #expect(model.pickupError == nil)
        #expect(!model.isSavingPickup)
    }

    @Test
    func `a new pickup the server refuses says why and stays open`() async throws {
        let service = try FakePickupsService(
            clocks: [.success(clock())],
            writes: [.failure(refusal(422, "Client 1 has 500 pickups, the most a client can have."))],
        )
        let model = model(service)
        await model.load()
        let saved = await model.createPickup(clientID: "client-1", day: fixtureNow)
        #expect(!saved)
        #expect(model.pickupError == "Client 1 has 500 pickups, the most a client can have.")
    }

    @Test
    func `every client's clock loads the clients a new pickup can be for, and one client's does not`() async {
        let clients = [
            ClientReference(id: "client-1", number: 1, name: "Jane Roe", codeLetters: "JR", colorName: "coral"),
            ClientReference(id: "client-2", number: 2, name: "Sam Poe", codeLetters: "SP", colorName: "teal"),
        ]
        let everyone = model(FakePickupsService(clients: clients), clientID: nil)
        await everyone.loadClients()
        #expect(everyone.clients == clients)

        let service = FakePickupsService(clients: clients)
        let one = model(service)
        await one.loadClients()
        #expect(one.clients.isEmpty)
        #expect(service.calls.isEmpty)
    }
}

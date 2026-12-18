import Core
import DesignSystem
import Foundation
import ListoraAPI
import Testing
@testable import ClientsFeature

/// The contract's clients and items as the feature's own values, and the feature's details as
/// the contract's request bodies.
struct ClientMappingTests {
    private typealias Schemas = Components.Schemas

    private func decode<Value: Decodable>(_ json: String, as _: Value.Type = Value.self) throws -> Value {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(Value.self, from: Data(json.utf8))
    }

    @Test
    func `the design system's client colors are the contract's, name for name`() {
        #expect(Set(ClientColor.allCases.map(\.rawValue)) == Set(Schemas.KnownClientColor.allCases.map(\.rawValue)))
        for color in ClientColor.allCases {
            #expect(color.known.rawValue == color.rawValue)
        }
    }

    @Test
    func `a client is read with everything the seller keeps about them`() throws {
        let client = try Client(decode("""
        {
          "id": "c1", "number": 2, "name": "Sam Poe", "codeLetters": "SP", "color": "teal",
          "phone": "555 010 0199", "email": "sam@example.com", "updateCadence": "weekly",
          "payoutMethod": { "label": "Venmo", "handle": "@sam-poe" },
          "itemCount": 12, "nextCode": "SP013",
          "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
        }
        """, as: Schemas.Client.self))
        #expect(client.number == 2)
        #expect(client.reference.heading == "Client 2 - Sam Poe - SP")
        #expect(client.color == .teal)
        #expect(client.updateCadence == .weekly)
        #expect(client.payout?.summary == "Venmo @sam-poe")
        #expect(client.itemCount == 12)
        #expect(client.nextCode == "SP013")
    }

    @Test
    func `a client's two numbers are read in the server's words, and a copy saved before them still reads`() throws {
        let client = try Client(decode("""
        {
          "id": "c1", "number": 2, "name": "Sam Poe", "codeLetters": "SP", "color": "teal",
          "updateCadence": "weekly", "itemCount": 14, "forSaleItemCount": 8, "soldItemCount": 4,
          "itemsNote": "8 for sale, 4 sold", "nextCode": "SP015",
          "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
        }
        """, as: Schemas.Client.self))
        #expect(client.itemsNote == "8 for sale, 4 sold")
        // Every item still counts for what it is used for: whether the client can be deleted.
        #expect(client.itemCount == 14)

        // The clients as the installed app saved them on the device, before the two numbers.
        let before = try Client(decode("""
        {
          "id": "c1", "number": 2, "name": "Sam Poe", "codeLetters": "SP", "color": "teal",
          "updateCadence": "weekly", "itemCount": 14, "nextCode": "SP015",
          "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
        }
        """, as: Schemas.Client.self))
        #expect(before.itemsNote == nil)
        #expect(before.itemCount == 14)
    }

    @Test
    func `a color or a cadence added after this build still shows`() throws {
        let client = try Client(decode("""
        {
          "id": "c1", "number": 3, "name": "Sam Poe", "codeLetters": "SP", "color": "periwinkle",
          "updateCadence": "monthly", "itemCount": 0, "nextCode": "SP001",
          "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
        }
        """, as: Schemas.Client.self))
        // An unknown shade is drawn as the one for the client's number.
        #expect(client.color == ClientColor.suggested(forClientNumber: 3))
        #expect(client.updateCadence == .other("monthly"))
        #expect(client.updateCadence.title == "monthly")
        #expect(client.payout == nil)
    }

    @Test
    func `the clients come by number, with what waits to be sorted`() throws {
        let directory = try ClientDirectory(decode("""
        {
          "data": [
            { "id": "c2", "number": 2, "name": "Sam Poe", "codeLetters": "SP", "color": "teal",
              "updateCadence": "before_payday", "itemCount": 1, "nextCode": "SP002",
              "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-01T10:00:00Z" },
            { "id": "c1", "number": 1, "name": "Jane Roe", "codeLetters": "JR", "color": "magenta",
              "updateCadence": "weekly", "itemCount": 3, "nextCode": "JR004",
              "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-01T10:00:00Z" }
          ],
          "unsortedItemCount": 4, "ownItemCount": 7
        }
        """, as: Schemas.ClientList.self))
        #expect(directory.clients.map(\.number) == [1, 2])
        #expect(directory.unsortedItemCount == 4)
        #expect(directory.ownItemCount == 7)
    }

    @Test
    func `a client's item is read with its client, code, price, and photo, and never its system code`() throws {
        let item = try ClientItem(decode("""
        {
          "id": "i1", "sku": "AJ-000184", "status": "listed", "title": "Wool blend coat",
          "listPrice": { "amountCents": 4800, "currency": "USD" },
          "coverPhoto": {
            "id": "p1", "itemId": "i1", "position": 0, "role": "front", "status": "ready",
            "width": 1200, "height": 1500, "sha256": "\(String(repeating: "a", count: 64))",
            "urls": { "thumbnail": "https://photos.example/t.jpg", "listing": "https://photos.example/l.jpg" },
            "ocrLines": [], "barcodes": [], "createdAt": "2026-12-01T10:00:00Z"
          },
          "listings": [], "ownership": "client",
          "client": { "id": "c1", "number": 1, "name": "Jane Roe", "codeLetters": "JR", "color": "magenta" },
          "clientCode": "JR044",
          "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-01T10:00:00Z"
        }
        """, as: Schemas.ItemSummary.self))
        #expect(item.ownership == .client)
        #expect(item.client?.heading == "Client 1 - Jane Roe - JR")
        #expect(item.code == "JR044")
        #expect(item.codeNumber == 44)
        #expect(item.priceText == "$48.00")
        #expect(item.statusLabel == "Listed")
        #expect(item.thumbnailURL?.absoluteString == "https://photos.example/t.jpg")
        #expect(item.photoURL?.absoluteString == "https://photos.example/l.jpg")
        #expect(item.photoAspectRatio == 0.8)
        #expect(!item.spokenSummary.contains("AJ-000184"))
    }

    @Test
    func `an item given back to its client says Returned and its day, whatever its status, until undone`() throws {
        let summary = { (status: String, returnedOn: String?) in
            try ClientItem(decode("""
            {
              "id": "i1", "sku": "AJ-000184", "status": "\(status)", "title": "Wool blend coat",
              "listings": [], "ownership": "client",
              "client": { "id": "c1", "number": 1, "name": "Jane Roe", "codeLetters": "JR", "color": "magenta" },
              "clientCode": "JR044"\(returnedOn.map { ", \"returnedOn\": \"\($0)\"" } ?? ""),
              "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-01T10:00:00Z"
            }
            """, as: Schemas.ItemSummary.self))
        }
        let english = Locale(identifier: "en_US")
        let march = try #require(ISO8601DateFormatter().date(from: "2027-03-05T12:00:00Z"))
        let nextYear = try #require(ISO8601DateFormatter().date(from: "2028-01-05T12:00:00Z"))
        // Once its listing ended its status reads `ready`, and it is not ready to list.
        for status in ["ready", "listed", "draft", "archived"] {
            let back = try summary(status, "2027-03-01")
            #expect(back.returnedOn == "2027-03-01")
            #expect(back.returnedLabel(now: march, locale: english) == "Returned Mar 1")
            #expect(back.statusLabel == back.returnedLabel())
            #expect(back.spokenSummary.hasSuffix(back.statusLabel))
        }
        let back = try summary("ready", "2027-03-01")
        #expect(back.returnedLabel(now: nextYear, locale: english) == "Returned Mar 1, 2027")
        #expect(back.withCode("JR045").returnedOn == "2027-03-01", "a new code keeps the day")
        // Undone, it is back exactly as it was; and one that sold all the same says Sold.
        #expect(try summary("ready", nil).statusLabel == "Ready to list")
        #expect(try summary("sold", "2027-03-01").statusLabel == "Sold")
        #expect(try summary("ready", "soon").statusLabel == "Returned soon")
    }

    @Test
    func `an item from before clients, or of a kind this build does not know, waits with the unsorted ones`() throws {
        let json = """
        { "id": "i1", "sku": "AJ-000184", "status": "ready", "listings": [], %@
          "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-01T10:00:00Z" }
        """
        for ownership in ["", "\"ownership\": \"unsorted\",", "\"ownership\": \"loaned\","] {
            let item = try ClientItem(decode(
                json.replacingOccurrences(of: "%@", with: ownership),
                as: Schemas.ItemSummary.self,
            ))
            #expect(item.ownership == .unsorted)
            #expect(item.client == nil)
            #expect(item.priceText == nil)
            #expect(item.photoAspectRatio == nil)
        }
    }

    @Test
    func `a client's details are sent whole, and a phone, email, or payout left out is cleared`() {
        let details = ClientDetails(
            name: "Jane Roe", codeLetters: "JR", color: .cobalt, updateCadence: .weekly,
            payout: ClientPayout(label: "Cash"),
        )
        let replace = details.replaceBody
        #expect(replace.name == "Jane Roe")
        #expect(replace.codeLetters == "JR")
        #expect(replace.color == .cobalt)
        #expect(replace.updateCadence == .weekly)
        #expect(replace.phone == nil)
        #expect(replace.email == nil)
        #expect(replace.payoutMethod?.label == "Cash")
        #expect(replace.payoutMethod?.handle == nil)
        let create = details.createBody
        #expect(create.color == .cobalt)
        #expect(create.updateCadence == .weekly)
    }

    @Test
    func `a move names the client, and asks for codes only for a client's items`() {
        #expect(ItemDestination.client("c1").ownerChoice == .init(ownership: .client, clientId: "c1"))
        #expect(ItemDestination.own.ownerChoice == .init(ownership: .own))
        #expect(ClientItemsFilter.client("c1").clientID == "c1")
        #expect(ClientItemsFilter.client("c1").ownership == .client)
        #expect(ClientItemsFilter.own.ownership == .own)
        #expect(ClientItemsFilter.own.clientID == nil)
        #expect(ClientItemsFilter.unsorted.ownership == .unsorted)
    }
}

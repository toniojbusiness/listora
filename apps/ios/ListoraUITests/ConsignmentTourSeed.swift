import XCTest

/// What the tour needs on the stack, made once: the two invented clients with a bag each, the
/// seller's own item and one to sort, a pickup past its 90 days, a client's sale on estimated
/// fees, and a client who is due an update.
struct ConsignmentTourSeed {
    /// One of the stack's invented clients, with the pickup the seed made for them.
    struct Client: Decodable {
        let id: String
        let number: Int
        let pickupId: String
    }

    struct Item: Decodable {
        let id: String
        let sku: String
    }

    /// A client only by their number ("Client 3").
    struct Numbered: Decodable {
        let number: Int
    }

    /// A pickup past its 90 days and one of its items, never listed.
    struct GiveBack: Decodable {
        let client: Client
        let unlisted: Item
    }

    /// A client's item that sold on estimated fees.
    struct Sale: Decodable {
        let client: Numbered
        let item: Item
    }

    /// A client who is due an update.
    struct Update: Decodable {
        let client: Numbered
    }

    let jane: Client
    let janeItems: [Item]
    let unsorted: Item
    let giveBack: GiveBack
    let sale: Sale
    let update: Update

    static func make(on stack: E2EStack) async throws -> ConsignmentTourSeed {
        let giveBack: GiveBack = try await post(stack, "pickups/give-back")
        let clients: [Client] = try await post(stack, "clients")
        guard let jane = clients.first, clients.count > 1 else {
            throw RequirementFailed(description: "the stack seeded no clients")
        }
        var janeItems: [Item] = []
        for title in ["Levi's 501 Jeans", "Free People Midi Dress", "Patagonia Fleece Pullover"] {
            try await janeItems.append(post(stack, "items", [
                "details": ["title": title],
                "owner": ["ownership": "client", "clientId": jane.id, "pickupId": jane.pickupId],
            ]))
        }
        let sam = clients[1]
        let _: Item = try await post(stack, "items", [
            "details": ["title": "Carhartt Chore Jacket"],
            "owner": ["ownership": "client", "clientId": sam.id, "pickupId": sam.pickupId],
        ])
        let _: Item = try await post(stack, "items", [
            "details": ["title": "Vintage Band Tee"],
            "owner": ["ownership": "own"],
        ])
        let unsorted: Item = try await post(stack, "items", ["details": ["title": "Madewell Pocket Tee"]])
        return try await ConsignmentTourSeed(
            jane: jane,
            janeItems: janeItems,
            unsorted: unsorted,
            giveBack: giveBack,
            sale: post(stack, "consignment/sale"),
            update: post(stack, "client-updates/client"),
        )
    }

    private static func post<Body: Decodable>(
        _ stack: E2EStack,
        _ path: String,
        _ body: [String: Any] = [:],
    ) async throws -> Body {
        guard let base = stack.controlURL else {
            throw RequirementFailed(description: "the local stack has no control endpoint")
        }
        var request = URLRequest(url: base.appending(path: path))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        // Seeding lists an item on the fake eBay and waits for its read-back.
        request.timeoutInterval = 300
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(status) else {
            throw RequirementFailed(
                description: "seeding \(path) answered \(status): \(String(bytes: data, encoding: .utf8) ?? "")",
            )
        }
        return try JSONDecoder().decode(Body.self, from: data)
    }
}

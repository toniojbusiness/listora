import XCTest

extension E2EStack {
    /// A haul of `count` items bought for `totalCents` at `source`, with these items in it, made
    /// through the API (`createHaul`): each item's cost is then its share.
    func createHaul(itemIDs: [String], totalCents: Int, count: Int, source: String) async throws {
        var request = URLRequest(url: apiURL.appending(path: "v1/hauls"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(UUID().uuidString, forHTTPHeaderField: "Idempotency-Key")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "total": ["amountCents": totalCents, "currency": "USD"],
            "itemCount": count,
            "purchaseSource": source,
            "itemIds": itemIDs,
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
    }
}

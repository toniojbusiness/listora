import XCTest

extension E2EStack {
    /// A long inventory for this account: `count` invented items written straight into the
    /// stack's database, each with a photo (`POST /items/many`). Answers their SKUs in the
    /// Inventory list's order, the newest added first.
    func seedLongInventory(count: Int) async throws -> [String] {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: "items/many"))
        request.httpMethod = "POST"
        request.timeoutInterval = 120
        request.httpBody = try JSONSerialization.data(withJSONObject: ["email": email, "count": count])
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
        struct Seeded: Decodable {
            let skus: [String]
        }
        return try JSONDecoder().decode(Seeded.self, from: data).skus
    }
}

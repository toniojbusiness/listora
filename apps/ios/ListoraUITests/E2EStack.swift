import XCTest

/// The local stack's API and signed-in session, from xcodebuild's `TEST_RUNNER_` variables.
struct E2EStack {
    let apiURL: URL
    let token: String
    let email: String
    /// The stack's control endpoint (packages/e2e/src/control.ts).
    let controlURL: URL?

    static func fromEnvironment() throws -> E2EStack {
        let environment = ProcessInfo.processInfo.environment
        guard let url = environment["LISTORA_E2E_API_BASE_URL"].flatMap(URL.init(string:)),
              let token = environment["LISTORA_E2E_ACCESS_TOKEN"]
        else {
            throw XCTSkip("Needs the local stack. Run `make ios-test`, which starts it.")
        }
        return E2EStack(
            apiURL: url,
            token: token,
            email: environment["LISTORA_E2E_EMAIL"] ?? "e2e@listora.test",
            controlURL: environment["LISTORA_E2E_CONTROL_URL"].flatMap(URL.init(string:)),
        )
    }

    /// A new account on the stack, signed in through the dev sign-in: for a test whose screens
    /// depend on what the account holds. The stack's own account is shared by every test of a
    /// run, so once the tests that make them have run it has clients (Add Item then waits to be
    /// told whose the items are) and sales (a scan's prices are scaled to them). The stack's
    /// seeds go to its own account, never to this one.
    func freshAccount() async throws -> E2EStack {
        let email = "e2e-\(UUID().uuidString.prefix(8).lowercased())@listora.test"
        _ = try await devAuth("codes", body: ["email": email], expecting: 202)
        // The code is printed to the API's log, which the control endpoint reads.
        var code: String?
        for _ in 0 ..< 50 where code == nil {
            code = try await devSignInCode(for: email)
            if code == nil {
                try await Task.sleep(for: .milliseconds(200))
            }
        }
        let session = try await devAuth(
            "sessions",
            body: ["email": email, "code": XCTUnwrap(code, "the API never logged a sign-in code for \(email)")],
            expecting: 200,
        )
        struct Session: Decodable {
            let accessToken: String
        }
        let token = try JSONDecoder().decode(Session.self, from: session).accessToken
        return E2EStack(apiURL: apiURL, token: token, email: email, controlURL: controlURL)
    }

    private func devAuth(_ path: String, body: [String: String], expecting status: Int) async throws -> Data {
        var request = URLRequest(url: apiURL.appending(path: "dev/auth/\(path)"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, status, String(bytes: data, encoding: .utf8) ?? "")
        return data
    }

    /// The newest dev sign-in code the API logged for `email`; nil while it has logged none.
    private func devSignInCode(for email: String) async throws -> String? {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var url = base.appending(path: "dev/sign-in-code")
        url.append(queryItems: [URLQueryItem(name: "email", value: email)])
        let (data, response) = try await URLSession.shared.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        struct Code: Decodable {
            let code: String
        }
        return try JSONDecoder().decode(Code.self, from: data).code
    }

    /// The item as the API has it (`getItemBySku`).
    func item(sku: String) async throws -> SavedItem {
        var request = URLRequest(url: apiURL.appending(path: "v1/skus/\(sku)"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        return try JSONDecoder().decode(SavedItem.self, from: data)
    }

    /// A ready-to-list item with processed photos, made through the API (`POST /items`); `details`
    /// replace the control endpoint's own (for example a `listPrice`).
    func seedReadyItem(details: [String: Any] = [:]) async throws -> SeededItem {
        let data = try await control("items", method: "POST", body: details.isEmpty ? [:] : ["details": details])
        return try JSONDecoder().decode(SeededItem.self, from: data)
    }

    /// A ready item already live on eBay, confirmed by the fake eBay (`POST /items/listed`).
    func seedListedItem() async throws -> SeededItem {
        let data = try await control("items/listed", method: "POST", body: [:])
        return try JSONDecoder().decode(SeededItem.self, from: data)
    }

    /// Records a sale of one item by hand through the API (`createSale`, "Mark as sold").
    func recordSale(itemID: String, marketplace: String, priceCents: Int) async throws {
        var request = URLRequest(url: apiURL.appending(path: "v1/sales"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(UUID().uuidString, forHTTPHeaderField: "Idempotency-Key")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "marketplace": marketplace,
            "items": [["itemId": itemID, "salePrice": ["amountCents": priceCents, "currency": "USD"]]],
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201, String(bytes: data, encoding: .utf8) ?? "")
    }

    /// The profit dashboard's summary as the API reports it (`getProfit`).
    func profitSummary(firstDay: String, lastDay: String, timeZone: String) async throws -> ProfitSummary {
        var components = URLComponents(url: apiURL.appending(path: "v1/profit"), resolvingAgainstBaseURL: false)
        components?.queryItems = [
            URLQueryItem(name: "from", value: firstDay),
            URLQueryItem(name: "to", value: lastDay),
            URLQueryItem(name: "timeZone", value: timeZone),
        ]
        var request = try URLRequest(url: XCTUnwrap(components?.url))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(ProfitReportBody.self, from: data).summary
    }

    /// The seller's sales in total and per marketplace, as the API reports them (`getSalesSummary`).
    func salesSummary() async throws -> SalesSummaryBody {
        var request = URLRequest(url: apiURL.appending(path: "v1/sales/summary"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(SalesSummaryBody.self, from: data)
    }

    /// A ready item, kept in bin B-12, that sold on eBay and ships by tomorrow
    /// (`POST /today/sold-item`): a Today ship card.
    func seedSoldItem() async throws -> SoldItem {
        let data = try await control("today/sold-item", method: "POST", body: [:])
        return try JSONDecoder().decode(SoldItem.self, from: data)
    }

    /// Pack check on, and two sold items to pack whose labels Listora read: order A's and order
    /// B's (`POST /pack/orders`, the double-print fixtures).
    func seedPackOrders() async throws -> [PackOrderSeed] {
        let data = try await control("pack/orders", method: "POST", body: [:])
        return try JSONDecoder().decode([PackOrderSeed].self, from: data)
    }

    /// Makes the fake eBay fail the next matching request (`POST /ebay/faults`).
    func injectEbayFault(action: String, type: String, message: String? = nil) async throws {
        var fault: [String: Any] = ["type": type]
        fault["message"] = message
        _ = try await control("ebay/faults", method: "POST", body: ["action": action, "fault": fault])
    }

    /// Puts the user's eBay connection in a health state as the daily check records it
    /// (`POST /connections/ebay`): `degraded`, `reauth_required`, or back to `connected`.
    func setEbayConnection(_ status: String) async throws {
        _ = try await control("connections/ebay", method: "POST", body: ["status": status])
    }

    /// Removes every fault a test injected (`DELETE /ebay/faults`), so a test never inherits one.
    func clearEbayFaults() async throws {
        _ = try await control("ebay/faults", method: "DELETE", body: nil)
    }

    /// A ready item whose Depop listing is being published (`POST /items/depop`): the publish
    /// waits for the phone, which runs Depop.
    func seedQueuedDepopListing() async throws -> SeededListing {
        let data = try await control("items/depop", method: "POST", body: [:])
        return try JSONDecoder().decode(SeededListing.self, from: data)
    }

    /// Makes the fake Depop show a check on the next matching page (`POST /depop/faults`):
    /// `captcha`, `bot_check`, `login_challenge`, or `session_expired`.
    func injectDepopCheck(action: String, type: String) async throws {
        _ = try await control("depop/faults", method: "POST", body: ["action": action, "fault": ["type": type]])
    }

    /// Removes every check a test asked the fake Depop for (`DELETE /depop/faults`).
    func clearDepopChecks() async throws {
        _ = try await control("depop/faults", method: "DELETE", body: nil)
    }

    /// The newest sign-in link the fake Depop "emailed" (`GET /depop/sign-in-link`).
    func depopSignInLink() async throws -> String {
        let data = try await control("depop/sign-in-link", method: "GET", body: nil)
        return try JSONDecoder().decode([String: String].self, from: data)["link"] ?? ""
    }

    /// The fake Depop's products (`GET /depop/products`).
    func depopProducts() async throws -> [DepopProduct] {
        let data = try await control("depop/products", method: "GET", body: nil)
        return try JSONDecoder().decode([DepopProduct].self, from: data)
    }

    /// A buyer makes an offer on the fake Depop product (`POST /depop/offers`).
    func addDepopOffer(slug: String, amountCents: Int) async throws {
        _ = try await control("depop/offers", method: "POST", body: ["slug": slug, "amountCents": amountCents])
    }

    /// Every answer to an offer the fake Depop took (`GET /depop/offer-answers`).
    func depopOfferAnswers() async throws -> [DepopOfferAnswer] {
        let data = try await control("depop/offer-answers", method: "GET", body: nil)
        return try JSONDecoder().decode([DepopOfferAnswer].self, from: data)
    }

    /// The word the seller types before a removal, and the header a request carries it in
    /// (`Listora-Confirm: remove`): the API ends a listing or unlinks a shop only with it, so a
    /// test that asks the API itself sends it, as the app does after its question.
    static let typedRemovalHeader = "Listora-Confirm"
    static let typedRemoval = "remove"

    /// Unlinks the marketplace through the API (`disconnectConnection`), so a test starts with
    /// nothing linked there and no work waiting for a phone; nothing to unlink is fine.
    func unlink(_ marketplace: String) async throws {
        var request = URLRequest(url: apiURL.appending(path: "v1/connections/\(marketplace)"))
        request.httpMethod = "DELETE"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.typedRemoval, forHTTPHeaderField: Self.typedRemovalHeader)
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue([200, 404].contains(status), String(bytes: data, encoding: .utf8) ?? "")
    }

    /// The listing as the API reports it (`getListing`).
    func listing(id: String) async throws -> SavedListing {
        var request = URLRequest(url: apiURL.appending(path: "v1/listings/\(id)"))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, String(bytes: data, encoding: .utf8) ?? "")
        return try JSONDecoder().decode(SavedListing.self, from: data)
    }

    /// Ends the listing through the API (`endListing`), as the item screen's End listing does once
    /// the word is typed.
    func endListing(id: String) async throws {
        var request = URLRequest(url: apiURL.appending(path: "v1/listings/\(id)/end"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(UUID().uuidString, forHTTPHeaderField: "Idempotency-Key")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.typedRemoval, forHTTPHeaderField: Self.typedRemovalHeader)
        request.httpBody = try JSONSerialization.data(withJSONObject: ["reason": "not_available"])
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 202, String(bytes: data, encoding: .utf8) ?? "")
    }

    private func control(_ path: String, method: String, body: [String: Any]?) async throws -> Data {
        let base = try XCTUnwrap(controlURL, "the local stack has no control endpoint")
        var request = URLRequest(url: base.appending(path: path))
        request.httpMethod = method
        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200 ..< 300).contains(status), String(bytes: data, encoding: .utf8) ?? "")
        return data
    }
}

struct DepopOfferAnswer: Decodable, Equatable {
    let offerId: String
    let action: String
    let counterCents: Int?
}

struct SeededItem: Decodable {
    let id: String
    let sku: String
}

struct SeededListing: Decodable {
    let id: String
    let sku: String
    let listingId: String
}

/// A product on the fake Depop site.
struct DepopProduct: Decodable {
    let slug: String
    /// `ONSALE`, `SOLD`, or `DELETED`.
    let status: String
    let priceCents: Int
    let description: String
}

/// The parts of the contract's `Listing` the tests check.
struct SavedListing: Decodable {
    struct StatusDisplay: Decodable {
        let label: String
    }

    let status: String
    let statusDisplay: StatusDisplay
}

struct PackOrderSeed: Decodable {
    let id: String
    let sku: String
    let saleId: String
    let trackingNumber: String
}

struct SoldItem: Decodable {
    let id: String
    let sku: String
    let saleId: String
    let saleItemId: String
}

/// The parts of the contract's `Item` the test checks.
struct SavedItem: Decodable {
    let status: String
    let details: SavedDetails
    let fieldProvenance: [String: String]
    let haul: SavedHaul?
}

/// The parts of the contract's `Haul` the test checks.
struct SavedHaul: Decodable {
    let id: String
    let total: SavedMoney
    let itemCount: Int
    let itemsAdded: Int
}

struct SavedDetails: Decodable {
    let listPrice: SavedMoney?
    let floorPrice: SavedMoney?
    let cost: SavedMoney?
    let purchaseSource: String?
    let colors: [String]?
    let sizeLabel: String?
    let pattern: String?
    let flaws: [String]?
    let keywords: [String]?
}

struct SavedMoney: Decodable {
    let amountCents: Int
}

/// The parts of the contract's `ProfitReport` the test checks.
struct ProfitReportBody: Decodable {
    let summary: ProfitSummary
}

struct ProfitSummary: Decodable {
    let netProfit: SavedMoney
    let revenue: SavedMoney
    let salesCount: Int
    /// What the seller keeps, once the stack's account has a client (docs/features/profit.md).
    let keep: SellerKeepBody?
}

/// The parts of the contract's `SellerKeep` the tests check.
struct SellerKeepBody: Decodable {
    struct Part: Decodable {
        let label: String
        let amount: SavedMoney
    }

    let label: String
    /// Absent in a year report while a fee or cost it counts is not final.
    let amount: SavedMoney?
    let parts: [Part]
    let estimated: Bool
    let note: String?
}

/// The parts of the contract's `SalesSummary` the test checks.
struct SalesSummaryBody: Decodable {
    struct Totals: Decodable {
        let salesCount: Int
        let revenue: SavedMoney
    }

    struct Marketplace: Decodable {
        let marketplace: String
        let salesCount: Int
        let revenue: SavedMoney
    }

    let total: Totals
    let marketplaces: [Marketplace]
}

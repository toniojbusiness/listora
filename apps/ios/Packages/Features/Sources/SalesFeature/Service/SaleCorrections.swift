import APIClient
import Foundation
import ListoraAPI

typealias SaleFigures = Components.Schemas.SaleFigures

/// Correcting a recorded sale's figures (`correctSale`, docs/features/sales.md, "Correcting a
/// sale"). Only the figures given change, and only in Listora: nothing goes to a shop. A sale on
/// a paid statement is refused with `confirmation_required` and the sentence saying by how much
/// the client's share would differ, until the request carries the word she typed
/// (`TypedRemoval`). Its own protocol so the model's tests run against a fake.
protocol SaleCorrecting: Sendable {
    func correct(saleID: String, _ figures: SaleFigures, timeZone: String) async throws(APIFailure) -> Sale
}

/// ``SaleCorrecting`` over the generated client.
struct APISaleCorrections: SaleCorrecting {
    let client: Client

    func correct(saleID: String, _ figures: SaleFigures, timeZone: String) async throws(APIFailure) -> Sale {
        let output: Operations.CorrectSale.Output
        do {
            output = try await client.correctSale(
                path: .init(saleId: saleID),
                query: .init(timeZone: timeZone),
                body: .json(figures),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response):
            do {
                return try response.body.json
            } catch {
                throw APIFailure(error)
            }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .conflict(response): throw APIFailure(statusCode: 409, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }
}

/// A sale's figures cannot be corrected here (previews, and a test that needs none).
struct NoSaleCorrections: SaleCorrecting {
    func correct(saleID _: String, _: SaleFigures, timeZone _: String) async throws(APIFailure) -> Sale {
        throw .networkUnavailable
    }
}

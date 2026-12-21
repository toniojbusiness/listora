import APIClient
import Foundation
import ListoraAPI

/// A listing whose newest change, a listing or a put back for sale, failed, with its shop's
/// form as the next try sends it (`FailedPost`, docs/features/failed-posts.md).
typealias FailedPost = Components.Schemas.FailedPost
typealias FailedPostField = Components.Schemas.FailedPostField

extension APIInventoryService {
    func failedPosts(itemID: String?, listingID: String?) async throws(APIFailure) -> [FailedPost] {
        let output = try await call {
            try await client.listFailedPosts(query: .init(itemId: itemID, listingId: listingID, limit: 100))
        }
        switch output {
        case let .ok(response): return try body { try response.body.json }.data
        case let .badRequest(response): throw APIFailure(statusCode: 400, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }
}

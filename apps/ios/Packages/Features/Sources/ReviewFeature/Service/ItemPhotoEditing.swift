import APIClient
import Foundation
import ListoraAPI

typealias Photo = Components.Schemas.Photo

/// The changes Edit makes to a saved item's photos (docs/features/inventory.md, "Editing a saved
/// item"): their order, and removing one. Each is the item's own in Listora: a listing that is
/// already on a shop keeps the photos it has there. A protocol so the model's tests run against
/// a fake.
protocol ItemPhotoEditing: Sendable {
    /// The item's photos as the server has them now, the cover first (`getItem`).
    func photos(itemID: String) async throws(APIFailure) -> [Photo]
    /// Puts the item's photos in this order, every one of them once, the cover first
    /// (`reorderItemPhotos`); the photos as the server has them now.
    func reorder(itemID: String, photoIDs: [String]) async throws(APIFailure) -> [Photo]
    /// Deletes one photo of the item for good (`deleteItemPhoto`). A photo that is already gone
    /// counts as removed.
    func remove(itemID: String, photoID: String) async throws(APIFailure)
}

/// ``ItemPhotoEditing`` over the generated client.
struct APIItemPhotos: ItemPhotoEditing {
    let client: Client

    func photos(itemID: String) async throws(APIFailure) -> [Photo] {
        let output: Operations.GetItem.Output
        do {
            output = try await client.getItem(path: .init(itemId: itemID))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response):
            do {
                return try response.body.json.photos
            } catch {
                throw APIFailure(error)
            }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func reorder(itemID: String, photoIDs: [String]) async throws(APIFailure) -> [Photo] {
        let output: Operations.ReorderItemPhotos.Output
        do {
            output = try await client.reorderItemPhotos(
                path: .init(itemId: itemID),
                body: .json(.init(photoIds: photoIDs)),
            )
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case let .ok(response):
            do {
                return try response.body.json.data
            } catch {
                throw APIFailure(error)
            }
        case let .notFound(response): throw APIFailure(statusCode: 404, response: response)
        case let .unprocessableContent(response): throw APIFailure(statusCode: 422, response: response)
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }

    func remove(itemID: String, photoID: String) async throws(APIFailure) {
        let output: Operations.DeleteItemPhoto.Output
        do {
            output = try await client.deleteItemPhoto(path: .init(itemId: itemID, photoId: photoID))
        } catch {
            throw APIFailure(error)
        }
        switch output {
        case .noContent, .notFound: return
        case let .default(statusCode, response): throw APIFailure(statusCode: statusCode, response: response)
        }
    }
}

/// Where the photos cannot be changed (a preview, a test of something else): every change is
/// refused in words that are safe to show.
struct NoItemPhotos: ItemPhotoEditing {
    private var refusal: APIFailure {
        APIFailure(statusCode: nil, code: "unavailable", message: "Photos can't be changed here.", retryable: false)
    }

    func photos(itemID _: String) async throws(APIFailure) -> [Photo] {
        throw refusal
    }

    func reorder(itemID _: String, photoIDs _: [String]) async throws(APIFailure) -> [Photo] {
        throw refusal
    }

    func remove(itemID _: String, photoID _: String) async throws(APIFailure) {
        throw refusal
    }
}

import APIClient
import Foundation
import ListoraAPI
import Observation

/// One listing that did not go through, for its details: the shop's form as the next try sends
/// it, what the failed try's record says of each field, and Try again
/// (docs/features/failed-posts.md). Nothing is changed by opening or closing it: a field is
/// changed only by the seller, on the screens that already change it, and Try again is the
/// listing's own retry.
@MainActor
@Observable
final class FailedPostDetailsModel: Identifiable {
    enum Phase: Equatable {
        case loading
        case loaded
        /// It is no longer a failed listing: it was tried again, or it went through.
        case gone
        case failed(message: String)
    }

    /// Which of the seller's own screens a field is changed on.
    enum Editor: Equatable {
        /// The item's own details and photos (Edit item).
        case item
        /// This listing's own title, description, price, and category for its shop.
        case listing
    }

    let listingID: String
    private(set) var post: FailedPost?
    private(set) var phase: Phase
    private(set) var isTrying = false
    /// Why Try again was refused, in the server's words.
    private(set) var problem: String?

    private let service: any InventoryService
    /// One key for a try, sent again as it is when its answer never arrived.
    private var tryKey: String?

    /// `post` is the failed listing when it is already read; without it, `load` reads it.
    init(listingID: String, post: FailedPost? = nil, service: any InventoryService) {
        self.listingID = listingID
        self.post = post
        self.service = service
        phase = post == nil ? .loading : .loaded
    }

    /// Reads the failed listing as it is now: at first, and after she changed something, so the
    /// field shows what the next try sends.
    func load() async {
        do {
            let posts = try await service.failedPosts(itemID: nil, listingID: listingID)
            if let read = posts.first {
                post = read
                phase = .loaded
            } else {
                phase = .gone
            }
        } catch {
            // What is on screen stays; with nothing on screen, the reason shows.
            if post == nil {
                phase = .failed(message: error.message)
            }
        }
    }

    /// The fields in the order the server gives them: the refused ones first, then the form's own.
    var fields: [FailedPostField] {
        post?.fields ?? []
    }

    /// How Try again sends the listing; nil when it cannot be tried from here.
    var tryAgain: Components.Schemas.KnownFailedPostTryAgain? {
        post?.tryAgain?.value1
    }

    /// The screen that changes a field, when the field can be changed now and this build has it.
    func editor(of field: FailedPostField) -> Editor? {
        switch field.editor?.value1 {
        case .item, .photos: .item
        case .listing: .listing
        case nil: nil
        }
    }

    /// Sends the listing again, as the item and the listing are now. True once it is queued; the
    /// item's screen then shows its progress.
    func tryAgainNow() async -> Bool {
        guard !isTrying, let post, let way = tryAgain else { return false }
        isTrying = true
        problem = nil
        defer { isTrying = false }
        let key = tryKey ?? UUID().uuidString
        tryKey = key
        do {
            switch way {
            case .retry:
                _ = try await service.retry(operationID: post.id, idempotencyKey: key)
            case .publish:
                _ = try await service.perform(.publish(listingID: post.listingId), idempotencyKey: key)
            case .relist:
                _ = try await service.perform(.relist(listingID: post.listingId), idempotencyKey: key)
            }
            return true
        } catch {
            // A refusal is final for this key; an answer that never arrived is sent again as is.
            if error.statusCode != nil {
                tryKey = nil
            }
            problem = error.message
            return false
        }
    }
}

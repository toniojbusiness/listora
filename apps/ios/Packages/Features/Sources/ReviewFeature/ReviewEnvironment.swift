import APIClient
import Core
import Foundation
import ListoraAPI
import SwiftUI

/// Everything the review and price screens need, built once at launch by `AppDependencies`.
@MainActor
public final class ReviewEnvironment {
    let service: any ReviewService
    /// The changes Edit makes to a saved item's photos.
    let photos: any ItemPhotoEditing
    let meter: InteractionMeter
    let listingCopy: ListingCopyStore
    let recentSources: RecentPurchaseSources
    let timing: ReviewTiming
    /// Speech to text for spoken corrections on the review.
    let transcriber: any VoiceTranscriber
    /// Putting a saved item, or a batch's saved items, in a storage bin
    /// (docs/features/storage-bins.md); without it the saved screens offer no bin.
    public var binPicker: BinPicking?
    /// The sheet a client's page opens on an item (the Clients feature's, from `AppDependencies`):
    /// its code, and moving it to another client or to the seller's own. The review opens the
    /// same one, so there is one way to move an item; without it the review offers no move. It
    /// answers nil where the clients' screens are not there.
    public var clientItemSheet: ClientItemSheet?
    /// "Add photos" for a saved item, in its Edit (the Add Item feature's, from
    /// `AppDependencies`); without it Edit moves and removes photos but adds none.
    public var photoAdder: PhotoAdding?

    public convenience init(
        apiClient: APIClient,
        meter: InteractionMeter,
        listingCopy: ListingCopyStore,
        transcriber: any VoiceTranscriber,
        defaults: UserDefaults = .standard,
    ) {
        self.init(
            service: APIReviewService(client: apiClient.client),
            photos: APIItemPhotos(client: apiClient.client),
            meter: meter,
            listingCopy: listingCopy,
            recentSources: RecentPurchaseSources(defaults: defaults),
            transcriber: transcriber,
        )
    }

    init(
        service: any ReviewService,
        photos: any ItemPhotoEditing = NoItemPhotos(),
        meter: InteractionMeter,
        listingCopy: ListingCopyStore,
        recentSources: RecentPurchaseSources,
        transcriber: any VoiceTranscriber,
        timing: ReviewTiming = .standard,
    ) {
        self.service = service
        self.photos = photos
        self.meter = meter
        self.listingCopy = listingCopy
        self.recentSources = recentSources
        self.transcriber = transcriber
        self.timing = timing
    }

    /// Forgets the recent purchase sources (`LISTORA_RESET_LOCAL_DATA`).
    public static func resetLocalData(defaults: UserDefaults = .standard) {
        RecentPurchaseSources(defaults: defaults).reset()
    }

    /// The review flow for one item: analysis progress, review, cost, price, and the saved item.
    /// `onFinished` runs when the seller leaves the saved item ("Done") or asks to change the
    /// photos.
    public func flow(for request: ItemReviewRequest, onFinished: @escaping @MainActor (ItemReviewOutcome) -> Void)
        -> some View
    {
        ReviewFlowView(environment: self, request: request, onFinished: onFinished)
            .environment(\.binPicking, binPicker)
            .environment(\.clientItemSheet, clientItemSheet)
    }

    /// Edit, for an item that is already saved (the item screen's Edit): its photos, details,
    /// measurements, list price, and cost. `onFinished` hears whether a change was saved.
    public func editor(forItem itemID: String, onFinished: @escaping @MainActor (Bool) -> Void) -> some View {
        ItemEditView(
            model: ItemEditModel(itemID: itemID, service: service, photos: photos),
            onFinished: onFinished,
        )
        .environment(\.photoAdding, photoAdder)
    }

    /// The rapid review of a batch's items (docs/features/batch.md): `onEvent` hears of each saved
    /// item as it is saved, and of the seller finishing.
    public func batchFlow(
        for request: BatchReviewRequest,
        onEvent: @escaping @MainActor (BatchReviewEvent) -> Void,
    ) -> some View {
        BatchReviewView(environment: self, request: request, onEvent: onEvent)
            .environment(\.binPicking, binPicker)
            .environment(\.clientItemSheet, clientItemSheet)
    }

    func makeModel(for request: ItemReviewRequest) -> ReviewFlowModel {
        ReviewFlowModel(
            request: request,
            service: service,
            meter: meter,
            listingCopy: listingCopy,
            recentSources: recentSources,
            timing: timing,
        )
    }
}

/// The bin picker another feature provides (Pack check's, from `AppDependencies`): the items, and
/// what to do with the bin they went in (nil when taken out of one).
public struct BinPicking: Sendable {
    let screen: @MainActor @Sendable (BinRequest, @escaping @MainActor @Sendable (BinChoice?) -> Void) -> AnyView

    public init(
        screen: @escaping @MainActor @Sendable (BinRequest, @escaping @MainActor @Sendable (BinChoice?) -> Void)
            -> AnyView,
    ) {
        self.screen = screen
    }
}

/// The sheet another feature provides (Add Item's, from `AppDependencies`) to add photos to an
/// item that is already saved: the item, how many more photos it can take, and what to do when
/// the seller is done, with how many were added.
public struct PhotoAdding: Sendable {
    let screen: @MainActor @Sendable (String, Int, @escaping @MainActor @Sendable (Int) -> Void) -> AnyView

    public init(
        screen: @escaping @MainActor @Sendable (String, Int, @escaping @MainActor @Sendable (Int) -> Void) -> AnyView,
    ) {
        self.screen = screen
    }
}

/// The item sheet another feature provides (the Clients feature's, from `AppDependencies`), for
/// an item as the lists name it; nil when there is none to show.
public typealias ClientItemSheet = @MainActor (Components.Schemas.ItemSummary) -> AnyView?

extension EnvironmentValues {
    @Entry var binPicking: BinPicking?
    @Entry var photoAdding: PhotoAdding?
    @Entry var clientItemSheet: ClientItemSheet?
}

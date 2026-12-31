import APIClient
import Core
import Foundation
import ListoraAPI
import Observation
import SwiftUI

/// The sales screens the item screen opens, which the sales feature implements: "Mark as sold"
/// for an item, and one sale.
@MainActor
public struct SaleScreens {
    /// The "Mark as sold" sheet; its second argument gets the recorded sale's id.
    public let markSold: (MarkSoldRequest, @escaping @MainActor (String) -> Void) -> AnyView
    /// A sale's screen, pushed on the item's navigation stack.
    public let sale: (String) -> AnyView

    public init(
        markSold: @escaping (MarkSoldRequest, @escaping @MainActor (String) -> Void) -> AnyView,
        sale: @escaping (String) -> AnyView,
    ) {
        self.markSold = markSold
        self.sale = sale
    }
}

/// One item's place in the pulling stage (Pack check's, docs/features/pack-check.md, "Pulling"),
/// which the item's screen keeps while it shows a sold item: "Ready to pack" for an item that
/// sold and waits to ship, and "Put it back" once it is pulled. It has nothing to show for any
/// other item, or while Pack check is off.
@MainActor
public struct ItemPulling {
    /// Whether there is anything to show.
    let isShown: @MainActor () -> Bool
    /// Reads where the item stands. It only reads.
    let load: @MainActor () async -> Void
    /// The server's sentence, with the button that fits it.
    let row: @MainActor () -> AnyView

    public init(
        isShown: @escaping @MainActor () -> Bool,
        load: @escaping @MainActor () async -> Void,
        row: @escaping @MainActor () -> AnyView,
    ) {
        self.isShown = isShown
        self.load = load
        self.row = row
    }
}

/// Opens the task an assisted listing waits on (the task inbox's screen, from `AppDependencies`):
/// the item, the operation, and what to do once the task is done or dismissed.
public typealias TaskDestination = @MainActor (
    _ itemID: String,
    _ operationID: String,
    _ onFinished: @escaping @MainActor () -> Void,
) -> AnyView

/// The review of a server item that is still a draft (the review feature's flow), handed over by
/// `AppDependencies` so the two features never import each other.
public typealias ItemReviewScreen = @MainActor (
    ItemReviewRequest,
    _ onFinished: @escaping @MainActor (ItemReviewOutcome) -> Void,
) -> AnyView

/// Everything the inventory, item, and listing screens need, built once at launch by
/// `AppDependencies`.
@MainActor
public final class InventoryEnvironment {
    let service: any InventoryService
    let listingCopy: ListingCopyStore
    let detailTiming: DetailTiming
    /// Where the list's choices and her place are kept on the device.
    let defaults: UserDefaults
    /// Whether a session exists; signed out, the inventory never calls the API.
    let isSignedIn: @MainActor () -> Bool
    /// Opens the sign-in, for a signed-out screen's Sign in button.
    let onSignIn: @MainActor () -> Void
    /// "Mark as sold" and the sale screen; without them the item screen offers neither.
    let saleScreens: SaleScreens?
    /// The task screen for an assisted step; without one, the item screen offers no "Open task".
    let taskDestination: TaskDestination?
    /// Reviews a draft item, also one that is not a draft on this iPhone (made on another device,
    /// or before a reinstall); without one, the item screen offers no "Review item".
    public var reviewScreen: ItemReviewScreen?
    /// Edit, for an item that is already saved (the review feature's editor): the item's id, and
    /// what hears whether a change was saved. Without it, the item screen offers no Edit.
    public var editScreen: (@MainActor (String, @escaping @MainActor (Bool) -> Void) -> AnyView)?
    /// Prints the item's sticker (Pack check's, docs/features/pack-check.md); without it, the
    /// item screen offers no "Print sticker".
    public var stickerScreen: (@MainActor (StickerRequest) -> AnyView)?
    /// Saves an item's sticker as a file from a list (``StickerSaving``); without it, the lists
    /// offer no "Save sticker".
    public var stickerSaving: StickerSaving?
    /// Putting the item in a storage bin (docs/features/storage-bins.md): scan the bin's sticker or
    /// pick one; its second argument hears the bin once Listora has it. Without it, the item
    /// screen only shows the bin.
    public var binPicker: (@MainActor (BinRequest, @escaping @MainActor (BinChoice?) -> Void) -> AnyView)?
    /// Whether Pack check is on: the item screen then shows "Print sticker" near its top, and
    /// offers the sticker once the item is listed.
    public var isPackCheckOn: @MainActor () -> Bool = { false }
    /// A sold item's place in the pulling stage, by the item's system code (``ItemPulling``).
    /// Without it, the item screen shows nothing of pulling.
    public var pulling: (@MainActor (_ sku: String) -> ItemPulling)?
    /// The marketplace work this iPhone runs now, for the item screen's progress; without it,
    /// the screen shows only the server's status.
    public weak var phoneProgress: (any PhoneWorkProgressSource)?
    /// Listing refresh's setting and each item's own cadence; without it, the item screen offers
    /// no "Refresh this item".
    var refreshService: (any ListingRefreshService)?
    /// Smart price drops' rules and planned drops; without it, the item screen offers no price
    /// drop and Settings has no Price drops.
    var priceDropService: (any PriceDropService)?
    /// What shows of each marketplace (docs/features/verified-features.md): refresh only where
    /// it passed live; without it, nothing of refresh shows.
    public var features: MarketplaceFeatures?
    /// Facts another feature adds to an item's photo card on a client's page (the pickup clock's
    /// days left, docs/features/pickups.md); without it a card shows only Inventory's own tags.
    public var cardTags: (@MainActor (ItemCardFacts) -> [ItemCardTag])?
    /// What a card of a client's page opens, as a sheet (the Clients feature's: the item's code,
    /// moving it to another client or to the seller's own, and the way on to the item screen);
    /// without it a card opens the item screen.
    public var clientItemSheet: (@MainActor (Components.Schemas.ItemSummary) -> AnyView)?
    /// Scan a sticker (docs/features/pack-check.md), at the top of the list beside its search:
    /// the camera reads an item's or a bin's sticker and opens it. Until the app sets it, the
    /// list has no such button.
    public var scanButton: (@MainActor () -> AnyView)?
    /// Counts up when a client page's items changed or the seller pulled the page down (the
    /// Clients feature's count), and the page's items are read again; without it they are read
    /// when the page appears.
    public var clientItemsRevision: (@MainActor () -> Int)?
    /// Whether something is changing her items without the list's doing: a check of her shops,
    /// an import, a change this device is making on a shop. When it ends, the list reads the
    /// rows on screen again. Without it the list reads them when it appears.
    public var isChangingItems: (@MainActor () -> Bool)?
    /// A filter for the list to apply when it next appears (the Today card for drafts).
    private var requestedFilter: InventoryFilter?
    /// An item to open, with List everywhere, when the list next appears (List it now).
    private var requestedItem: String?
    /// How many items need the seller, for the Inventory tab's badge.
    public let attention: InventoryAttention
    /// The listings that did not go through, read while the app is open, and what opens of
    /// them by itself (docs/features/failed-posts.md).
    public let failedPosts: FailedPostsModel

    /// `phoneWork` runs at once the listing changes queued for this phone.
    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        listingCopy: ListingCopyStore,
        saleScreens: SaleScreens? = nil,
        taskDestination: TaskDestination? = nil,
        onSignIn: @escaping @MainActor () -> Void = {},
        phoneWork: (any PhoneWorkTrigger)? = nil,
        defaults: UserDefaults = .standard,
    ) {
        self.init(
            service: APIInventoryService(client: apiClient.client) { [weak phoneWork] in
                phoneWork?.runPhoneWork(.userAction)
            },
            listingCopy: listingCopy,
            isSignedIn: { accessTokens.grant != nil },
            onSignIn: onSignIn,
            saleScreens: saleScreens,
            taskDestination: taskDestination,
            defaults: defaults,
        )
        refreshService = APIListingRefreshService(client: apiClient.client)
        priceDropService = APIPriceDropService(client: apiClient.client)
    }

    init(
        service: any InventoryService,
        listingCopy: ListingCopyStore,
        detailTiming: DetailTiming = .standard,
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        onSignIn: @escaping @MainActor () -> Void = {},
        saleScreens: SaleScreens? = nil,
        taskDestination: TaskDestination? = nil,
        defaults: UserDefaults = .standard,
    ) {
        self.service = service
        self.listingCopy = listingCopy
        self.detailTiming = detailTiming
        self.defaults = defaults
        self.isSignedIn = isSignedIn
        self.onSignIn = onSignIn
        self.saleScreens = saleScreens
        self.taskDestination = taskDestination
        attention = InventoryAttention(service: service, isSignedIn: isSignedIn)
        failedPosts = FailedPostsModel(service: service, isSignedIn: isSignedIn)
    }

    /// Settings > Listing refresh, for Settings' navigation stack; nil without a refresh service,
    /// or while refresh passed live on no marketplace.
    public func refreshSettingsScreen() -> AnyView? {
        guard features?.showsAnywhere(.listingRefresh) == true else { return nil }
        let showsDepopRelist = features?.shows(.listingRefresh, on: "depop") == true
        return refreshService.map {
            AnyView(ListingRefreshSettingsView(model: ListingRefreshSettingsModel(
                service: $0,
                showsDepopRelist: showsDepopRelist,
            )))
        }
    }

    /// Settings > Price drops, for Settings' navigation stack; nil without a price drop service,
    /// or while price drops passed live on no marketplace (docs/features/price-drops.md).
    public func priceDropsScreen() -> AnyView? {
        guard let features, features.showsAnywhere(.priceDrops) else { return nil }
        let testing = features.isTestingEverywhere(.priceDrops)
        return priceDropService.map {
            AnyView(PriceDropsView(model: PriceDropsModel(service: $0), testing: testing))
        }
    }

    /// The inventory section of a client's page (`ClientPageSection.inventory`, Core): the
    /// scope's items as a photo wall or a plain list, and for one client, posting their ready
    /// items in bulk. It goes in the page's scroll view, inside the page's navigation stack.
    public func clientSection(for scope: ClientScope) -> some View {
        ClientInventorySection(environment: self, scope: scope)
    }

    /// The item screen, for another tab's navigation stack (a Today card opens it).
    /// What opens when listings fail while the app is open: one listing's details, or the
    /// short list of several (``FailedPostsModel/Presentation``).
    public func failedPostsScreen(
        _ presentation: FailedPostsModel.Presentation,
        onClose: @escaping @MainActor () -> Void,
    ) -> some View {
        FailedPostsSheet(environment: self, posts: presentation.posts, onClose: onClose)
    }

    public func itemDetail(itemID: String) -> some View {
        ItemDetailView(environment: self, itemID: itemID)
    }

    /// The item a scanned sticker names by its system code (docs/features/pack-check.md, "Scan a
    /// sticker"), to open its screen; nil when the account has no item with that code.
    public func itemID(forSKU sku: String) async throws(APIFailure) -> String? {
        do {
            return try await service.item(sku: sku).id
        } catch {
            if error.statusCode == 404 {
                return nil
            }
            throw error
        }
    }

    /// Forgets the seller's inventory layout and order, back to the photo grid, newest added first,
    /// and a client page's layout, back to the photo wall (`LISTORA_RESET_LOCAL_DATA`).
    public static func resetLocalData(defaults: UserDefaults) {
        defaults.removeObject(forKey: InventoryLayout.storageKey)
        defaults.removeObject(forKey: ItemSort.storageKey)
        defaults.removeObject(forKey: InventoryPlace.storageKey)
        defaults.removeObject(forKey: ClientInventoryLayout.storageKey)
    }

    /// Forgets the search, the filters, and the place kept for the next launch: they are the
    /// person's who signed out.
    public func signedOut() {
        defaults.removeObject(forKey: InventoryPlace.storageKey)
    }

    /// Shows the drafts the next time the inventory appears.
    public func showDrafts() {
        requestedFilter = .drafts
    }

    /// Opens the item the next time the inventory appears, with List everywhere open.
    public func listItem(id: String) {
        requestedItem = id
    }

    /// The item asked for since the list last appeared, once.
    func takeRequestedItem() -> String? {
        defer { requestedItem = nil }
        return requestedItem
    }

    /// The filter asked for since the list last appeared, once.
    func takeRequestedFilter() -> InventoryFilter? {
        defer { requestedFilter = nil }
        return requestedFilter
    }

    /// The Inventory tab's list, or with a `scope` the items of a client's page.
    func makeListModel(scope: ClientScope? = nil) -> InventoryListModel {
        InventoryListModel(
            service: service,
            isSignedIn: isSignedIn,
            defaults: defaults,
            scope: scope,
            keepsPlace: scope == nil,
        )
    }

    /// "Post all of Client 1's ready items to...": the choice of one marketplace, then List all
    /// over that client's items that are not on it yet.
    func makeClientPosting(client: ClientReference) -> ClientPostingModel {
        ClientPostingModel(client: client, service: service) { [self] items in makeBulkAction(items: items) }
    }

    /// One change for these items (Inventory's selection, or one item's List everywhere).
    func makeBulkAction(items: [ItemSummary]) -> BulkActionModel {
        BulkActionModel(items: items, service: service, listingCopy: listingCopy, timing: detailTiming)
    }

    func makeDetailModel(itemID: String) -> ItemDetailModel {
        ItemDetailModel(itemID: itemID, service: service, timing: detailTiming)
    }

    func makeActivityModel(itemID: String) -> ItemActivityModel {
        ItemActivityModel(itemID: itemID, service: service)
    }

    /// The List flow, with `marketplace` (the row the seller tapped List on) selected.
    func makeListingFlow(item: Item, marketplace: String? = nil) -> ListingFlowModel {
        ListingFlowModel(item: item, service: service, listingCopy: listingCopy, marketplace: marketplace)
    }

    /// The review of one marketplace's listing alone, saved and not sent: for correcting a
    /// listing that did not go through (docs/features/failed-posts.md).
    func makeListingCorrection(item: Item, marketplace: String) -> ListingFlowModel {
        ListingFlowModel(item: item, service: service, listingCopy: listingCopy, correcting: marketplace)
    }

    /// The details of a listing that did not go through, read when they open.
    func makeFailedPostDetails(listingID: String) -> FailedPostDetailsModel {
        FailedPostDetailsModel(listingID: listingID, service: service)
    }
}

/// How many items need the seller (a listing whose newest change failed or waits for them), for
/// the Inventory tab's badge and the Needs you filter. Read when the app comes to the front and
/// each time Inventory loads; at most one page is counted, so a badge never claims more than it
/// read (`hasMore` then says there are more).
@MainActor
@Observable
public final class InventoryAttention {
    /// The items counted, at most one page.
    public private(set) var total = 0
    public private(set) var hasMore = false
    private let service: any InventoryService
    private let isSignedIn: @MainActor () -> Bool

    init(service: any InventoryService, isSignedIn: @escaping @MainActor () -> Bool) {
        self.service = service
        self.isSignedIn = isSignedIn
    }

    /// Reads the count again; a failed read keeps the last one.
    public func refresh() async {
        guard isSignedIn() else {
            total = 0
            hasMore = false
            return
        }
        guard let page = try? await service.items(InventoryQuery(filter: .needsYou), cursor: nil) else { return }
        total = page.items.count
        hasMore = page.nextCursor != nil
    }
}

import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// One item: photos, details, cost and profit, storage location, and its marketplaces, each with
/// the listing's status exactly as the server words it, its actions, and its history. While a
/// change runs the screen keeps reading the server, so the status follows the operation engine.
struct ItemDetailView: View {
    private let environment: InventoryEnvironment
    @State private var model: ItemDetailModel
    @State private var listingFlow: ListingFlowModel?
    @State private var priceChange: PriceChange?
    @State private var revision: ListingRevision?
    @State private var markingSold: MarkSoldRequest?
    @State private var openSale: SaleLink?
    @State private var openTask: OpenTask?
    @State private var editingSize = false
    @State private var reviewing = false
    @State private var showsActivity = false
    @State private var listEverywhere: BulkActionModel?
    @State private var failedDetails: FailedPostDetailsModel?
    @State private var printingSticker: StickerRequest?
    @State private var choosingBin: BinRequest?
    /// A sold item's place in the pulling stage, kept while its screen shows.
    @State private var pulling: ItemPulling?
    /// Just listed with Pack check on: the screen offers the item's sticker.
    @State private var offersSticker = false
    /// The item sold while this screen was open, so the sold stamp is pressed onto its tag.
    @State private var soldWhileOpen = false

    /// The assisted step whose task is open.
    private struct OpenTask: Identifiable {
        let operationID: String

        var id: String {
            operationID
        }
    }

    /// `listsEverywhere`: List everywhere opens once the item has loaded.
    private let listsEverywhere: Bool

    init(environment: InventoryEnvironment, itemID: String, listsEverywhere: Bool = false) {
        self.environment = environment
        self.listsEverywhere = listsEverywhere
        _model = State(initialValue: environment.makeDetailModel(itemID: itemID))
    }

    var body: some View {
        content
            .background(Palette.background)
            .toast($model.toast)
            .navigationTitle(model.item?.clientCode ?? "Item")
            .navigationBarTitleDisplayMode(.inline)
            .onChange(of: model.item?.isSold) { old, new in
                if old == false, new == true {
                    soldWhileOpen = true
                }
            }
            .task {
                await model.load()
                if listsEverywhere, !model.hasLoadedOnce {
                    openListEverywhere()
                }
                model.hasLoadedOnce = true
                await model.followChanges()
            }
            // A sold item's place in the pulling stage is read once the item is known, and again
            // with the item.
            .task(id: model.item?.isSold == true ? model.item?.sku : nil) { await loadPulling() }
            .refreshable {
                await model.load()
                await pulling?.load()
            }
            .modifier(ItemEditing(environment: environment, item: model.item) { Task { await model.refresh() } })
            // A change the server refused (the notice) is felt as well as shown.
            .sensoryFeedback(trigger: model.notice) { _, notice in notice == nil ? nil : .error }
            .sheet(
                item: $listingFlow,
                onDismiss: {
                    offersSticker = environment.stickerScreen != nil && environment.isPackCheckOn()
                    Task { await model.refresh() }
                },
                content: { flow in ListingFlowView(model: flow) { listingFlow = nil } },
            )
            .sheet(item: $printingSticker) { request in
                environment.stickerScreen?(request)
            }
            .binPickerSheet($choosingBin, picker: environment.binPicker) { Task { await model.refresh() } }
            .sheet(
                item: $markingSold,
                onDismiss: { Task { await model.refresh() } },
                content: { request in
                    environment.saleScreens?
                        .markSold(request) { saleID in openSale = SaleLink(id: saleID, isNew: true) }
                },
            )
            .navigationDestination(isPresented: $reviewing) {
                if let item = model.item, let review = environment.reviewScreen {
                    review(ItemReviewRequest(sessionID: item.id, itemID: item.id, sku: item.sku)) { outcome in
                        reviewing = false
                        Task {
                            await model.load()
                            if case .saved(_, listNow: true) = outcome {
                                openListEverywhere()
                            }
                        }
                    }
                }
            }
            .navigationDestination(isPresented: $showsActivity) {
                ItemActivityView(model: environment.makeActivityModel(itemID: model.itemID))
            }
            .navigationDestination(item: $openSale) { link in
                environment.saleScreens?.sale(link.id)
                    .celebration(trigger: link.isNew ? link.id : nil)
                    .onDisappear { Task { await model.refresh() } }
            }
            .sheet(item: $openTask, onDismiss: { Task { await model.refresh() } }, content: { task in
                if let destination = environment.taskDestination {
                    destination(model.itemID, task.operationID) { openTask = nil }
                }
            })
            .sheet(
                item: $listEverywhere,
                onDismiss: { Task { await model.refresh() } },
                content: { bulk in BulkActionSheet(model: bulk, kind: .list) { listEverywhere = nil } },
            )
            .failedPostDetailsSheet($failedDetails, environment: environment) { Task { await model.refresh() } }
            .sheet(isPresented: $editingSize) {
                SizeEditorView(current: model.item?.details.sizeLabel) { size in
                    await model.saveSize(size)
                }
            }
            .sheet(item: $revision) { revision in
                ReviseListingView(revision: revision) { variant in
                    Haptics.play(.tap)
                    self.revision = nil
                    Task {
                        await model.perform(
                            .revise(listingID: revision.listingID, variant: variant),
                            marketplace: revision.marketplace,
                        )
                    }
                }
            }
            .sheet(item: $priceChange) { change in
                PriceChangeView(change: change) {
                    await model.floor(on: change.marketplace)
                } save: { price in
                    Haptics.play(.tap)
                    priceChange = nil
                    Task {
                        await model.perform(
                            .changePrice(listingID: change.listingID, price: price),
                            marketplace: change.marketplace,
                        )
                    }
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading where model.item == nil:
            loading
        case let .failed(message) where model.item == nil:
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Item unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        default:
            if let item = model.item {
                details(of: item)
            }
        }
    }

    private var loading: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                SkeletonBlock(height: 240, cornerRadius: Radius.large)
                SkeletonBlock(width: 220, height: 22)
                SkeletonRow().cardStyle()
                SkeletonRow().cardStyle()
            }
            .padding(Spacing.md)
        }
        .scrollDisabled(true)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading item")
    }

    private func details(of item: Item) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    ItemTag(item: item, soldWhileOpen: soldWhileOpen)
                    ItemHeader(item: item)
                }
                ItemSavedCopyBanner(model: model)
                if let notice = model.notice {
                    Banner(
                        "That didn't go through",
                        message: notice,
                        tone: .failed,
                        onDismiss: { model.notice = nil },
                        identifier: "item.notice",
                    )
                    .transition(.rise)
                }
                ItemSaleBanners(
                    item: item, environment: environment, pulling: pulling, model: model,
                    openSale: $openSale, markingSold: $markingSold,
                ) { openTask = OpenTask(operationID: $0) }
                if item.status.value1 == .draft, environment.reviewScreen != nil {
                    // A draft from another device or an earlier install has no draft on this
                    // iPhone's Add Item tab: it is reviewed from here.
                    Banner(
                        "Review it before listing",
                        message: "Check its details and price, and it's ready to list everywhere.",
                        tone: .actionNeeded,
                        action: .init("Review item", identifier: "item.review") { reviewing = true },
                        identifier: "item.draft",
                    )
                }
                if stickerOnTop {
                    // Pack check is on: the sticker for the item's bag is the first thing to do.
                    stickerSection(for: item)
                }
                if item.isSold {
                    // Once it sold, its listings are no longer what the screen is for.
                    FoldedShops { marketplaces(of: item) }
                } else {
                    marketplaces(of: item)
                }
                MoneySection(item: item)
                itemActions(for: item)
                let chooseBin = environment.binPicker.map { _ in { choosingBin = BinRequest(item) } }
                DetailsSection(item: item, chooseBin: chooseBin) { editingSize = true }
                ActivityLink { showsActivity = true }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
            .motion(value: model.notice)
            .motion(value: model.rows)
        }
    }

    /// Reads a sold item's place in the pulling stage: nothing for one that has not sold.
    private func loadPulling() async {
        guard let item = model.item, item.isSold, let make = environment.pulling else { return }
        let pulling = pulling ?? make(item.sku)
        self.pulling = pulling
        await pulling.load()
    }

    /// "Mark as sold", and the item's sticker while Pack check is off.
    @ViewBuilder
    private func itemActions(for item: Item) -> some View {
        if environment.saleScreens != nil, !item.isSold {
            MarkSoldButton(item: item, request: $markingSold)
        }
        if !stickerOnTop {
            stickerSection(for: item)
        }
    }

    /// Whether "Print sticker" shows near the top of the screen: while Pack check is on and the
    /// item has not sold.
    private var stickerOnTop: Bool {
        environment.stickerScreen != nil && environment.isPackCheckOn() && model.item?.isSold != true
    }

    @ViewBuilder
    private func stickerSection(for item: Item) -> some View {
        if environment.stickerScreen != nil {
            ItemStickerSection(offers: $offersSticker) { printingSticker = StickerRequest(item) }
        }
    }
}

/// A sold item's shops, folded away under one line: its listings, their actions, and its schedule.
private struct FoldedShops<Content: View>: View {
    @ViewBuilder let content: Content
    @State private var isOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.lg) {
            Button { isOpen.toggle() } label: {
                ListRow(
                    isOpen ? "Hide shops and listings" : "Shops and listings",
                    subtitle: "Where it was for sale, and what you can still change there",
                    systemImage: isOpen ? "chevron.up" : "storefront",
                )
                .cardStyle(.flat)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("item.shops.toggle")
            if isOpen {
                content
            }
        }
        .motion(value: isOpen)
    }
}

/// What the item screen's buttons do.
extension ItemDetailView {
    /// Starts a change to a listing, which needs the server (`ItemDetailModel.canStartChange`).
    private func whenOnline(_ start: @escaping @MainActor () -> Void) {
        guard model.savedCopy != nil else { return start() }
        Task {
            guard await model.canStartChange() else { return }
            start()
        }
    }

    /// The List sheet for this item, where it can still be listed.
    private func openListEverywhere() {
        whenOnline {
            guard let item = model.item, model.rows.contains(where: { $0.actions.contains(.list) }) else { return }
            listEverywhere = environment.makeBulkAction(items: [ItemSummary(item)])
        }
    }

    private func perform(_ action: MarketplaceRowState.Action, on row: MarketplaceRowState) {
        // A task waiting for the seller is opened to read with no connection too.
        if case .openTask = action {
            return start(action, on: row)
        }
        if case .checkDetails = action, let listing = row.listing {
            return whenOnline { failedDetails = environment.makeFailedPostDetails(listingID: listing.id) }
        }
        whenOnline { start(action, on: row) }
    }

    private func start(_ action: MarketplaceRowState.Action, on row: MarketplaceRowState) {
        switch action {
        case .list:
            guard let item = model.item else { return }
            listingFlow = environment.makeListingFlow(item: item, marketplace: row.id)
        case .changePrice, .revise:
            openChange(action, of: row)
        case .end, .checkDetails:
            // The End button confirms on its card first, then calls `end(_:reason:)`; a failed
            // listing's details open from `perform`.
            break
        case .relist, .check:
            guard let listing = row.listing else { return }
            let request: ListingRequest = action == .relist
                ? .relist(listingID: listing.id)
                : .verify(listingID: listing.id)
            Task { await model.perform(request, marketplace: row.id) }
        case let .retry(operationID):
            Task { await model.retry(operationID: operationID, marketplace: row.id) }
        case let .tryNow(operationID):
            Task { await model.tryNow(operationID: operationID, marketplace: row.id) }
        case let .openTask(operationID):
            openTask = OpenTask(operationID: operationID)
        }
    }

    /// Change price, or Edit listing (tagged Testing in the owner's Test mode), for the row's live
    /// listing.
    private func openChange(_ action: MarketplaceRowState.Action, of row: MarketplaceRowState) {
        guard let listing = row.listing else { return }
        if action == .changePrice {
            priceChange = PriceChange(
                listingID: listing.id,
                marketplace: row.id,
                name: row.name,
                current: listing.variant?.price,
            )
            return
        }
        guard let variant = listing.variant else { return }
        revision = ListingRevision(
            listingID: listing.id,
            marketplace: row.id,
            name: row.name,
            current: variant,
            testing: environment.features?.isTesting(.revise, on: row.id) == true,
        )
    }

    /// The same change on each row's listing at once (Relist all, End all).
    private func performAll(_ rows: [MarketplaceRowState], _ request: (String) -> ListingRequest) {
        let requests = rows.compactMap { row -> (request: ListingRequest, marketplace: String)? in
            row.listing.map { (request($0.id), row.id) }
        }
        whenOnline { Task { await model.performAll(requests) } }
    }

    private func end(_ row: MarketplaceRowState, reason: EndReason) {
        guard let listing = row.listing else { return }
        whenOnline {
            Task { await model.perform(.end(listingID: listing.id, reason: reason.contract), marketplace: row.id) }
        }
    }
}

/// The marketplaces part of the item screen, apart so the view's body stays short.
extension ItemDetailView {
    /// Its marketplaces, each with its status and actions, then its refresh cadence and price drop.
    @ViewBuilder
    private func marketplaces(of item: Item) -> some View {
        MarketplacesSection(
            rows: model.rows,
            histories: model.histories,
            events: model.events,
            busyMarketplace: model.busyMarketplace,
            phoneProgress: environment.phoneProgress?.progress ?? [],
            isTesting: { action, marketplace in
                action == .revise && environment.features?.isTesting(.revise, on: marketplace) == true
            },
            perform: perform,
            end: { reason, row in end(row, reason: reason) },
            relistAll: { rows in performAll(rows) { .relist(listingID: $0) } },
            endAll: { reason, rows in performAll(rows) { .end(listingID: $0, reason: reason.contract) } },
            listEverywhere: openListEverywhere,
            loadEvents: { id in await model.loadEvents(operationID: id) },
        )
        ItemScheduleSections(item: item, environment: environment)
    }
}

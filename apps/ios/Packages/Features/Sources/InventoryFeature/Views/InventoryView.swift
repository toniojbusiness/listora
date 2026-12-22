import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// The seller's items and their status on every marketplace, with search and filters, as a grid
/// of large photos or as a list (``InventoryLayout``). More items load as she scrolls, and what
/// is loaded stays: each time the screen appears, on pull to refresh, when the app comes back
/// to the front, and when a check of her shops or an import ends, the rows on screen and the
/// top of the list are read again in place, so a new or changed item shows and her place is
/// kept (``InventoryListModel``).
/// The quick filters stay under the search field, on the screen's own background, so the items
/// scroll out of sight beneath them. `header` is the first thing in the list, under the quick
/// filters, and scrolls away with it, so it never covers an item: the app's banners (a
/// marketplace connection that needs attention) come from the caller (AppFeature), since a
/// feature never imports another.
public struct InventoryView<Header: View>: View {
    private let environment: InventoryEnvironment
    private let onAddItem: @MainActor () -> Void
    private let header: Header
    @State private var model: InventoryListModel
    @State private var path: [ItemRoute] = []
    @State private var bulk: BulkSheet?
    @State private var posting: ClientPostingModel?
    @AppStorage(InventoryLayout.storageKey) private var layout = InventoryLayout.standard
    /// Whether the items have scrolled up under the quick filters and the bar.
    @State private var itemsUnderBar = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase

    public init(
        environment: InventoryEnvironment,
        onAddItem: @escaping @MainActor () -> Void,
        @ViewBuilder header: () -> Header,
    ) {
        self.environment = environment
        self.onAddItem = onAddItem
        self.header = header()
        _model = State(initialValue: environment.makeListModel())
    }

    public var body: some View {
        NavigationStack(path: $path) {
            content
                .quickFilters(model, attention: environment.attention, itemsUnderBar: itemsUnderBar && showsList)
                .background(Palette.background)
                .navigationTitle(model.isSelecting ? selectionTitle : "Inventory")
                .navigationBarTitleDisplayMode(model.isSelecting ? .inline : .large)
                // Always shown: the quick filters under it would otherwise collapse it out of sight.
                .searchable(
                    text: $model.query.search,
                    placement: .navigationBarDrawer(displayMode: .always),
                    prompt: "Code, title, or brand",
                )
                .toolbar { toolbar }
                // While choosing items the selection bar takes the tab bar's place.
                .tabRailHidden(model.isSelecting)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if model.isSelecting {
                        SelectionBar(chosen: model.selection.count) { kind in
                            bulk = BulkSheet(
                                kind: kind,
                                model: environment.makeBulkAction(items: model.selectedItems),
                            )
                        }
                        .transition(.move(edge: .bottom))
                    }
                }
                .sheet(item: $bulk, onDismiss: {
                    model.stopSelecting()
                    Task {
                        await model.load()
                        await environment.attention.refresh()
                    }
                }, content: { sheet in
                    BulkActionSheet(model: sheet.model, kind: sheet.kind) { bulk = nil }
                })
                .sheet(item: $posting, onDismiss: {
                    Task {
                        await model.load()
                        await environment.attention.refresh()
                    }
                }, content: { posting in
                    ClientPostingSheet(model: posting) { self.posting = nil }
                })
                .navigationDestination(for: ItemRoute.self) { route in
                    // A standard push: a zoom transition would close the item on the pull-down
                    // that refreshes it.
                    ItemDetailView(
                        environment: environment,
                        itemID: route.itemID,
                        listsEverywhere: route.listsEverywhere,
                    )
                }
                // Runs each time the list appears (a tab switch, back from an item) and when the
                // query changes; typing waits a moment so each keystroke is not a request.
                .onAppear {
                    if let itemID = environment.takeRequestedItem() {
                        model.stopSelecting()
                        path = [ItemRoute(itemID: itemID, listsEverywhere: true)]
                    }
                    if let filter = environment.takeRequestedFilter() {
                        path = []
                        model.stopSelecting()
                        model.query.filter = filter
                    }
                }
                .task { await model.loadClients() }
                .task(id: model.query) {
                    if !model.query.search.isEmpty {
                        try? await Task.sleep(for: .milliseconds(300))
                        guard !Task.isCancelled else { return }
                    }
                    await model.load()
                    await environment.attention.refresh()
                }
                // Back from the background, where anything may have changed meanwhile.
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        Task { await model.refresh() }
                    }
                }
                // A check of her shops, an import, or a change this device was making ended.
                .onChange(of: environment.isChangingItems?() ?? false) { _, changing in
                    if !changing {
                        Task { await model.refresh() }
                    }
                }
        }
    }

    private var layoutButton: some View {
        Button {
            Motion.perform { layout = layout.other }
        } label: {
            Label(layout.switchTitle, systemImage: layout.switchSystemImage)
        }
        .sensoryFeedback(.selection, trigger: layout)
        .accessibilityIdentifier("inventory.layout")
    }

    /// One column at accessibility sizes, so titles and statuses keep their full width; otherwise
    /// as many columns of at least 150 points as fit (two on every iPhone).
    private var gridColumns: [GridItem] {
        if dynamicTypeSize.isAccessibilitySize {
            [GridItem(.flexible())]
        } else {
            [GridItem(.adaptive(minimum: 150), spacing: Spacing.md, alignment: .top)]
        }
    }

    private var content: some View {
        Group {
            if showsList {
                list
            } else {
                VStack(spacing: 0) {
                    header
                    phaseContent
                }
            }
        }
        .motion(value: model.phase)
        .motion(value: layout)
    }

    /// Whether the items are on screen (with `header` above them, in the list).
    private var showsList: Bool {
        model.phase != .signedOut && !model.items.isEmpty
    }

    private var list: some View {
        ScrollView {
            VStack(spacing: 0) {
                header
                itemStack
            }
        }
        .refreshable { await model.load() }
        // While the large title folds away the items only follow it up; past that they slide
        // under the quick filters and the bar.
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentOffset.y + geometry.contentInsets.top > 1
        } action: { _, under in
            itemsUnderBar = under
        }
        // Every loaded page's photos are fetched at once (about 50 KB each), so scrolling finds
        // them on disk instead of starting each download as its item comes into view.
        .task(id: model.items.count) {
            RemoteImageLoader.shared.prefetch(model.items.compactMap {
                $0.coverPhoto?.urls.flatMap { URL(string: $0.thumbnail) }
            })
        }
    }

    /// The items as a grid or a list, under the menu's filters.
    private var itemStack: some View {
        VStack(alignment: .leading, spacing: Spacing.md) {
            if let copy = model.savedCopy {
                Banner(
                    SavedCopy.title,
                    message: "\(copy.message()) \(NeedsInternet.changes)",
                    tone: .neutral,
                    systemImage: SavedCopy.systemImage,
                    action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                    identifier: "inventory.savedCopy",
                )
            }
            if model.hasMenuFilters {
                ActiveFilters(model: model)
            }
            // Filtered to one client: the shortcut that posts their ready items to one marketplace.
            if let client = model.query.owner?.client, !model.isSelecting {
                PostAllButton(client: client, needsInternet: model.savedCopy != nil) {
                    posting = environment.makeClientPosting(client: client)
                }
            }
            switch layout {
            case .grid:
                LazyVGrid(columns: gridColumns, alignment: .leading, spacing: Spacing.lg) {
                    ForEach(model.items, id: \.id) { item in
                        link(to: item) { InventoryGridCell(
                            item: item,
                            isSelecting: model.isSelecting,
                            isSelected: model.selection.contains(item.id),
                        ) }
                    }
                    if model.isLoadingMore {
                        SkeletonPhotoTile()
                    }
                }
            case .list:
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(model.items, id: \.id) { item in
                        link(to: item) { InventoryRow(
                            item: item,
                            isSelecting: model.isSelecting,
                            isSelected: model.selection.contains(item.id),
                        ) }
                    }
                    if model.isLoadingMore {
                        SkeletonRow().cardStyle(.ruled, padding: Spacing.sm)
                    }
                }
                .frame(maxWidth: Layout.readableWidth)
                .frame(maxWidth: .infinity)
            }
        }
        .padding(Spacing.md)
    }
}

/// Select mode: the toolbar while choosing, and what a tap on an item does.
extension InventoryView {
    private var selectionTitle: String {
        model.selection.isEmpty ? "Select items" : "\(model.selection.count) selected"
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if model.isSelecting {
            ToolbarItem(placement: .topBarLeading) {
                Button(model.allSelected ? "Deselect all" : "Select all") { model.toggleAll() }
                    .accessibilityIdentifier("inventory.selectAll")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { Motion.perform { model.stopSelecting() } }
                    .accessibilityIdentifier("inventory.selectDone")
            }
        } else {
            if model.phase != .signedOut, let scanButton = environment.scanButton {
                ToolbarItem(placement: .topBarLeading) { scanButton() }
            }
            // Only with items to lay out, or to choose from.
            if !model.items.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Select") { Motion.perform { model.startSelecting() } }
                        // Every change to the chosen items needs the server; the banner says so.
                        .disabled(model.savedCopy != nil)
                        .accessibilityIdentifier("inventory.select")
                }
                ToolbarItem(placement: .topBarTrailing) { layoutButton }
            }
            ToolbarItem(placement: .topBarTrailing) { InventoryFilterMenu(model: model) }
        }
    }

    /// An item's cell or row, opening the item (or, while selecting, choosing it). The list
    /// hears when it is on screen (``InventoryListModel/rowAppeared(_:)``). A long press starts
    /// selecting with the item.
    private func link(to item: ItemSummary, @ViewBuilder label: () -> some View) -> some View {
        Group {
            if model.isSelecting {
                Button { model.toggle(item.id) } label: { label() }
                    .accessibilityAddTraits(model.selection.contains(item.id) ? .isSelected : [])
                    .sensoryFeedback(.selection, trigger: model.selection.contains(item.id))
            } else {
                NavigationLink(value: ItemRoute(itemID: item.id)) { label() }
                    .contextMenu {
                        Button("Select", systemImage: "checkmark.circle") {
                            Motion.perform { model.startSelecting(with: item.id) }
                        }
                    }
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("inventory.row.\(item.sku)")
        .onScreen(in: model, itemID: item.id)
    }
}

/// What the screen shows without items: loading, signed out, failed, or empty.
extension InventoryView {
    @ViewBuilder
    private var phaseContent: some View {
        switch model.phase {
        case .loading where model.items.isEmpty:
            loading
        case .signedOut:
            EmptyStateView(
                systemImage: "person.crop.circle.badge.questionmark",
                title: "Sign in to see your inventory",
                message: "Your items and where each one stands on every shop show up here once you sign in.",
                action: .init("Sign in", systemImage: "person.crop.circle", handler: environment.onSignIn),
            )
            .accessibilityIdentifier("inventory.signedOut")
        case let .failed(message) where model.items.isEmpty:
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Inventory unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        default:
            empty
        }
    }

    @ViewBuilder
    private var loading: some View {
        switch layout {
        case .grid:
            ScrollView {
                LazyVGrid(columns: gridColumns, spacing: Spacing.lg) {
                    ForEach(0 ..< 6, id: \.self) { _ in
                        SkeletonPhotoTile()
                    }
                }
                .padding(Spacing.md)
            }
            .scrollDisabled(true)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading inventory")
        case .list:
            SkeletonList(label: "Loading inventory")
        }
    }

    @ViewBuilder
    private var empty: some View {
        if model.query == InventoryQuery(filter: .needsYou, sort: model.query.sort) {
            EmptyStateView(
                systemImage: "checkmark.circle",
                tone: .success,
                title: "Nothing needs you",
                message: "Every listing is going fine. An item shows up here when a change fails or waits for you.",
                action: .init("Show all items", systemImage: "square.grid.2x2") { model.clearFilters() },
            )
            .accessibilityIdentifier("inventory.nothingNeedsYou")
        } else if model.isFiltered {
            EmptyStateView(
                systemImage: "line.3.horizontal.decrease.circle",
                title: "No matching items",
                message: "No item matches this search or these filters.",
                action: .init("Clear filters", systemImage: "xmark.circle") { model.clearFilters() },
            )
            .accessibilityIdentifier("inventory.noMatches")
        } else {
            EmptyStateView(
                systemImage: "hanger",
                title: "No items yet",
                message: "Create an item once, and see where it's listed and what sold on every shop.",
                steps: [
                    "Take photos of the item",
                    "Check the details Listora suggests",
                    "List it on your shops",
                ],
                action: .init("Add item", systemImage: "camera.fill", handler: onAddItem),
            )
            .accessibilityIdentifier("inventory.empty")
        }
    }
}

/// An item in the navigation path.
struct ItemRoute: Hashable {
    let itemID: String
    /// Opens List everywhere once the item has loaded (List it now, after saving it).
    var listsEverywhere = false
}

extension InventoryView where Header == EmptyView {
    /// Inventory without a header.
    public init(environment: InventoryEnvironment, onAddItem: @escaping @MainActor () -> Void) {
        self.init(environment: environment, onAddItem: onAddItem) { EmptyView() }
    }
}

#Preview {
    InventoryView(environment: .preview) {}
}

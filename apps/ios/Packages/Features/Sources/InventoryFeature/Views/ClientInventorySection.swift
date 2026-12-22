import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// The inventory section of a client's page (`ClientPageSection.inventory`): the scope's items as
/// a wall of large photo cards with bright tags, the client's color on each, or as a plain list
/// for cross-checking; and for one client, "Post all of Client 1's ready items to...", the
/// shortcut into List all (``ClientPostingModel``). The page is the Clients feature's: this view
/// sits in its scroll view, inside its navigation stack. A card opens the Clients feature's item
/// sheet (`InventoryEnvironment.clientItemSheet`: the code, moving the item, and the item
/// screen), or the item screen itself where no sheet was handed over. That page shows the section
/// for a client and for My own; Everyone and To sort it lines up itself.
///
/// The items come from the server each time the section appears, each time the page's items
/// changed or the page was pulled down (`InventoryEnvironment.clientItemsRevision`), and when the
/// item sheet closes, in the scope's order (everyone's by client and code, a client's by code),
/// a page at a time as the wall is scrolled.
struct ClientInventorySection: View {
    private let environment: InventoryEnvironment
    private let scope: ClientScope
    @State private var model: InventoryListModel
    @State private var posting: ClientPostingModel?
    @State private var opened: ItemRoute?
    @State private var sheetItem: SheetItem?
    @AppStorage(ClientInventoryLayout.storageKey) private var layout = ClientInventoryLayout.standard

    init(environment: InventoryEnvironment, scope: ClientScope) {
        self.environment = environment
        self.scope = scope
        _model = State(initialValue: environment.makeListModel(scope: scope))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.md) {
            header
            if let client = scope.client, model.phase != .signedOut {
                PostAllButton(client: client, needsInternet: model.savedCopy != nil) {
                    posting = environment.makeClientPosting(client: client)
                }
            }
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .motion(value: layout)
        .task(id: environment.clientItemsRevision?() ?? 0) { await model.load() }
        .sheet(item: $sheetItem, onDismiss: {
            Task { await model.load() }
        }, content: { entry in
            environment.clientItemSheet?(entry.item)
        })
        .sheet(item: $posting, onDismiss: {
            Task {
                await model.load()
                await environment.attention.refresh()
            }
        }, content: { posting in
            ClientPostingSheet(model: posting) { self.posting = nil }
        })
        .navigationDestination(item: $opened) { route in
            ItemDetailView(environment: environment, itemID: route.itemID)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("clientInventory")
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
            SectionHeader("Items", subtitle: model.savedCopy?.lastUpdated())
                .frame(maxWidth: .infinity, alignment: .leading)
            if !model.items.isEmpty {
                Button {
                    Motion.perform { layout = layout.other }
                } label: {
                    Label(layout.switchTitle, systemImage: layout.switchSystemImage)
                        .labelStyle(.iconOnly)
                        .font(Typography.headline)
                        .frame(minWidth: Layout.minimumTapTarget, minHeight: Layout.minimumTapTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(Palette.brand)
                .sensoryFeedback(.selection, trigger: layout)
                .accessibilityIdentifier("clientInventory.layout")
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading where model.items.isEmpty:
            HStack(alignment: .top, spacing: Spacing.md) {
                SkeletonPhotoTile()
                SkeletonPhotoTile()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading items")
        case .signedOut:
            note("Sign in to see these items.", systemImage: "person.crop.circle.badge.questionmark")
        case let .failed(message) where model.items.isEmpty:
            Banner(
                "Items unavailable",
                message: message,
                tone: .failed,
                action: .init("Try again", identifier: "clientInventory.retry") { Task { await model.load() } },
                identifier: "clientInventory.failed",
            )
        default:
            if model.items.isEmpty {
                note(emptyMessage, systemImage: "hanger")
                    .accessibilityIdentifier("clientInventory.empty")
            } else {
                items
            }
        }
    }

    private var emptyMessage: String {
        switch scope {
        case .everyone: "No items yet. Add one from the Add tab."
        case let .client(client): "No items for \(client.label) yet. Add theirs from the Add tab, listing for them."
        case .own: "None of your own items yet."
        case .unsorted: "Nothing left to sort."
        }
    }

    private func note(_ text: String, systemImage: String) -> some View {
        Label(text, systemImage: systemImage)
            .font(Typography.subheadline)
            .foregroundStyle(Palette.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle(.flat)
    }

    @ViewBuilder
    private var items: some View {
        switch layout {
        case .wall:
            PhotoCardWall(
                model.items.map(WallItem.init),
                heightRatio: { 1 / $0.aspectRatio + 0.5 },
                card: { entry in link(to: entry.item, stickerOn: .onPhoto) { card(entry) } },
            )
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("clientPage.wall")
        case .list:
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(model.items, id: \.id) { item in
                    link(to: item, stickerOn: .inRow) {
                        ClientItemRow(item: item, scope: scope, hasStickerSlot: environment.offersStickerSaving)
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("clientPage.list")
        }
        if model.isLoadingMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .accessibilityLabel("Loading more items")
        }
    }

    private func card(_ entry: WallItem) -> some View {
        let item = entry.item
        return PhotoCard(
            // The code is one of the card's tags, so an untitled item is not named by it again.
            title: ItemName.besideCode(title: item.title),
            aspectRatio: entry.aspectRatio,
            clientColor: item.clientColor,
        ) {
            PhotoView(url: item.coverPhoto?.urls?.thumbnail, cornerRadius: 0)
                .overlay(alignment: .topTrailing) {
                    if environment.offersStickerSaving {
                        SaveStickerSlot().padding(Spacing.xxs)
                    }
                }
        } tags: {
            ForEach(ItemCardTags.tags(
                for: item,
                in: scope,
                extra: environment.cardTags?(item.cardFacts) ?? [],
            )) { tag in
                BrightTag(tag.text, systemImage: tag.systemImage, style: tag.style)
            }
        }
    }

    /// A card or row that opens the item, with its "Save sticker" button over it, and loads the
    /// next page when the last one appears.
    private func link(
        to item: ItemSummary,
        stickerOn place: SaveStickerButton.Place,
        @ViewBuilder label: () -> some View,
    ) -> some View {
        Button { open(item) } label: { label() }
            .buttonStyle(.plain)
            .accessibilityIdentifier("clientInventory.item.\(item.sku)")
            .saveStickerButton(for: item, in: environment, place: place)
            .task {
                if item.id == model.items.last?.id {
                    await model.loadMore()
                }
            }
    }
}

extension ClientInventorySection {
    /// Opens the item: the item sheet where one was handed over, otherwise the item screen.
    private func open(_ item: ItemSummary) {
        switch ClientItemOpening(sheetIsOffered: environment.clientItemSheet != nil) {
        case .sheet: sheetItem = SheetItem(item: item)
        case .itemScreen: opened = ItemRoute(itemID: item.id)
        }
    }
}

/// What a card of a client's page opens.
enum ClientItemOpening: Equatable {
    /// The Clients feature's item sheet.
    case sheet
    /// The item screen, pushed on the page's navigation stack.
    case itemScreen

    init(sheetIsOffered: Bool) {
        self = sheetIsOffered ? .sheet : .itemScreen
    }
}

/// The item whose sheet is open.
private struct SheetItem: Identifiable {
    let item: ItemSummary

    var id: String {
        item.id
    }
}

/// An item of the wall: the summary with an identity and its photo's shape.
private struct WallItem: Identifiable {
    let item: ItemSummary

    var id: String {
        item.id
    }

    var aspectRatio: CGFloat {
        item.coverAspectRatio.map { CGFloat($0) } ?? PhotoWall.defaultPhotoAspectRatio
    }
}

/// "Post all of Client 1's ready items to...": opens the choice of one marketplace.
/// From a saved copy of the items (no connection) it is not offered, and says why.
struct PostAllButton: View {
    let client: ClientReference
    var needsInternet = false
    let open: @MainActor () -> Void

    var body: some View {
        Button("Post all of \(client.label)'s ready items to...", systemImage: "tag.fill", action: open)
            .buttonStyle(.listora(.secondary, size: .compact))
            .disabled(needsInternet)
            .accessibilityIdentifier("clientPosting.open")
        if needsInternet {
            Text(NeedsInternet.posting)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("clientPosting.needsInternet")
        }
    }
}

/// One item in a client page's plain list, for cross-checking: whose it is, its code, the item,
/// its price, and where it stands. On one line where the words fit in full (a wide window), the
/// codes and prices in columns; otherwise the code and standing under the title and the owner
/// under them, so nothing is cut short.
struct ClientItemRow: View {
    let item: ItemSummary
    let scope: ClientScope
    /// Leaves room at the row's end for the item's "Save sticker" button (``SaveStickerSlot``).
    var hasStickerSlot = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                stacked
            } else {
                ViewThatFits(in: .horizontal) {
                    oneLine
                    stacked
                }
            }
        }
        .cardStyle(.ruled, padding: Spacing.xs)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var title: some View {
        // The code is the row's tag, so an untitled item is not named by it again.
        Text(ItemName.besideCode(title: item.title))
            .font(Typography.headline)
            .foregroundStyle(Palette.textPrimary)
    }

    private var photo: some View {
        PhotoView(url: item.coverPhoto?.urls?.thumbnail, cornerRadius: Radius.small)
            .frame(width: 48, height: 48)
    }

    @ViewBuilder
    private var codeTag: some View {
        if let code = item.clientCode, let color = item.clientColor {
            BrightTag(code, style: .client(color))
        }
    }

    @ViewBuilder
    private var price: some View {
        if let price = item.shownPrice {
            Text(Formatting.money(price))
                .font(Typography.number)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize()
        }
    }

    private func meta(_ text: String) -> some View {
        Text(text)
            .font(Typography.footnote)
            .foregroundStyle(Palette.textSecondary)
    }

    /// Everything on one line; chosen only where no word of it is cut.
    private var oneLine: some View {
        HStack(alignment: .center, spacing: Spacing.sm) {
            photo
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                title.lineLimit(1)
                meta(ItemName.line(owner, standing)).lineLimit(1)
            }
            Spacer(minLength: Spacing.sm)
            codeTag
            price
            stickerSlot
        }
    }

    /// The title in full, then the code with where the item stands, then whose it is.
    private var stacked: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            photo
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                title.fixedSize(horizontal: false, vertical: true)
                FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xxs) {
                    codeTag
                    meta(standing)
                    price
                }
                if let owner {
                    meta(owner).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            stickerSlot
        }
    }

    @ViewBuilder
    private var stickerSlot: some View {
        if hasStickerSlot {
            SaveStickerSlot()
        }
    }

    /// Whose the item is, where the page mixes owners: "Client 1 · Jane Roe", "My own", "To sort".
    private var owner: String? {
        guard scope == .everyone else { return nil }
        if let client = item.client {
            return "Client \(client.number) · \(client.name)"
        }
        switch item.ownership?.value1 {
        case .own: return ClientScope.own.title
        case .unsorted: return ClientScope.unsorted.title
        case .client, nil: return nil
        }
    }

    private var standing: String {
        if item.isSold {
            return "Sold"
        }
        return item.standingLabel
    }
}

extension ItemSummary {
    /// The color of the item's client; nil for an item that is no client's.
    var clientColor: ClientColor? {
        client.map { ClientColor.named($0.colorName, clientNumber: Int($0.number)) }
    }
}

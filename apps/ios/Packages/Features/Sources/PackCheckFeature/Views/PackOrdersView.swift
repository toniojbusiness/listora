import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// The to-ship list: one card per order that still needs a package, then the ones packed today.
/// "Pack all" goes through every unpacked order in turn; a card packs just that one. Under each
/// card: its stickers to print, and its label with them (or the order's page on the marketplace,
/// where Listora can't print its label). The first time it opens, "How Pack check works" shows.
struct PackOrdersView: View {
    let environment: PackCheckEnvironment
    @Bindable var model: PackOrdersModel
    @State private var session: PackSessionModel?
    @State private var explaining = false

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle("Pack orders")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("How it works", systemImage: "questionmark.circle") { explaining = true }
                        .accessibilityIdentifier("pack.howItWorks")
                }
            }
            .task {
                if !environment.defaults.bool(forKey: PackCheckExplainer.seenKey) {
                    environment.defaults.set(true, forKey: PackCheckExplainer.seenKey)
                    explaining = true
                }
                await model.refresh()
            }
            .refreshable { await model.refresh() }
            .fullScreenCover(item: sessionBinding) { session in
                PackSessionView(model: session, environment: environment) {
                    self.session = nil
                }
            }
            .sheet(isPresented: $explaining) { PackCheckExplainerSheet() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 3, label: "Loading the orders to pack")
        case .signedOut:
            EmptyStateView(
                systemImage: "person.crop.circle.badge.questionmark",
                title: "Sign in to pack your orders",
                message: "Your sales to ship show up here once you sign in.",
            )
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Orders unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .loaded:
            if model.orders.isEmpty {
                EmptyStateView(
                    systemImage: "shippingbox",
                    title: "Nothing to pack",
                    message: "When an item sells, its order shows up here to pack.",
                )
                .accessibilityIdentifier("pack.empty")
            } else {
                list
            }
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.sm) {
                if model.readingLabels > 0 {
                    Banner(
                        "Reading shipping labels",
                        message: "Your \(ThisDevice.name) is reading \(readingCount) from the marketplaces. "
                            + "It only reads; nothing changes there.",
                        tone: .inProgress,
                    )
                }
                if !model.unpacked.isEmpty {
                    // The stage before packing: gather what sold from the shelves.
                    NavigationLink {
                        environment.pullScreen()
                    } label: {
                        Label("Pull items", systemImage: "qrcode.viewfinder")
                    }
                    .buttonStyle(ListoraButtonStyle(.secondary))
                    .accessibilityIdentifier("pack.pullItems")
                    if !model.ready.isEmpty {
                        Picker("Orders shown", selection: $model.showsReadyOnly) {
                            Text("All \(model.unpacked.count)").tag(false)
                            Text("Ready to pack \(model.ready.count)").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("pack.readyFilter")
                    }
                    if !model.shown.isEmpty {
                        Button {
                            start(model.shown)
                        } label: {
                            Label(startAllTitle, systemImage: "barcode.viewfinder")
                        }
                        .buttonStyle(ListoraButtonStyle(.primary))
                        .accessibilityIdentifier("pack.startAll")
                    }
                    SectionHeader("To pack", subtitle: toPackSubtitle)
                    ForEach(model.shown, id: \.saleId) { order in
                        // The order and its print actions, ruled off from the next order together.
                        VStack(alignment: .leading, spacing: Spacing.sm) {
                            Button { start([order]) } label: { PackOrderCard(order: order, ruled: false) }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("pack.order.\(order.items.first?.sku ?? order.saleId)")
                            OrderPrintActions(order: order, environment: environment) { [model] changed in
                                model.replace(changed)
                            }
                        }
                        .cardStyle(.ruled)
                    }
                }
                if !model.packed.isEmpty {
                    SectionHeader("Packed today")
                    ForEach(model.packed, id: \.saleId) { order in
                        Button { start([order]) } label: { PackOrderCard(order: order) }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("pack.order.\(order.items.first?.sku ?? order.saleId)")
                    }
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
    }

    /// "Pack 1 order", "Pack all 5 orders"; only the ready ones while the list shows those.
    private var startAllTitle: String {
        let count = model.shown.count
        if model.showsReadyOnly, !model.ready.isEmpty {
            return count == 1 ? "Pack 1 ready order" : "Pack \(count) ready orders"
        }
        return count == 1 ? "Pack 1 order" : "Pack all \(count) orders"
    }

    /// "5 not packed", and how many of them are ready once any is.
    private var toPackSubtitle: String {
        let notPacked = "\(model.unpacked.count) not packed"
        return model.ready.isEmpty ? notPacked : "\(notPacked), \(model.ready.count) ready to pack"
    }

    /// "a label", "3 labels".
    private var readingCount: String {
        model.readingLabels == 1 ? "a label" : "\(model.readingLabels) labels"
    }

    private func start(_ orders: [PackOrder]) {
        session = PackSessionModel(orders: orders, service: environment.service) { [model] order in
            model.replace(order)
        }
    }

    private var sessionBinding: Binding<PackSessionModel?> {
        Binding(get: { session }, set: { session = $0 })
    }
}

/// Stickers to print together, for the sheet.
struct StickerBatch: Identifiable {
    let id = UUID()
    let stickers: [StickerRequest]
}

extension StickerRequest {
    /// An order's item as its sticker: its client code, title, and shelf in words, its system code
    /// in the QR.
    init(_ item: PackItem) {
        self.init(
            sku: item.sku,
            title: item.title ?? item.description,
            locationCode: item.location?.code,
            clientCode: item.clientCode,
        )
    }
}

extension LabelPrintModel: Identifiable {
    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }
}

extension PackSessionModel: Identifiable {
    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }
}

/// One order on the to-ship list: what to pull from which bin, who it goes to, and its label.
struct PackOrderCard: View {
    let order: PackOrder
    /// Ruled off from the next card; off where the card's container is ruled instead.
    var ruled = true

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            ItemPhoto(url: order.items.first?.thumbnailUrl, side: 64)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(order.items.first?.title ?? order.description)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .lineLimit(2)
                if !itemLine.isEmpty {
                    Text(itemLine)
                        .font(Typography.sku)
                        .foregroundStyle(Palette.textSecondary)
                }
                // Where the items still on the shelf are; one already pulled is no longer there.
                if let findIt = BinCode.findIt(order.items.filter { $0.pulledAt == nil }.map { $0.location?.code }) {
                    Label(findIt, systemImage: "archivebox")
                        .font(Typography.smallEmphasis)
                        .foregroundStyle(Palette.textPrimary)
                }
                Text(buyerLine)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                StatusBadge(
                    order.labelStatus.label,
                    tone: StatusTone(order.labelStatus.tone),
                    showsIcon: StatusTone(order.labelStatus.tone) != .neutral,
                )
                ShippingNote(order: order)
                StatusBadge(
                    order.packStatus.label,
                    tone: StatusTone(order.packStatus.tone),
                    showsIcon: StatusTone(order.packStatus.tone) != .neutral,
                )
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // A day's orders are a list: ruled, not boxed.
        .modifier(RuledCard(ruled: ruled))
        .accessibilityElement(children: .combine)
    }

    private var itemLine: String {
        var parts: [String] = []
        if let code = order.items.first?.clientCode {
            parts.append(code)
        }
        if order.items.count > 1 {
            parts.append("+\(order.items.count - 1) more")
        }
        return parts.joined(separator: " · ")
    }

    private var buyerLine: String {
        let marketplace = MarketplaceName.of(order.marketplace)
        return order.buyerFirstName.map { "For \($0) on \(marketplace)" } ?? "Sold on \(marketplace)"
    }
}

/// An item's photo, square, with a placeholder until it loads.
struct ItemPhoto: View {
    let url: String?
    let side: CGFloat

    var body: some View {
        RemoteImage(url: url.flatMap(URL.init(string:))) {
            Image(systemName: "photo")
                .foregroundStyle(Palette.textSecondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Palette.surfaceSecondary)
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: Radius.medium))
        .accessibilityHidden(true)
    }
}

/// A marketplace's name as the seller knows it; an unknown one by its id.
enum MarketplaceName {
    static func of(_ marketplace: Components.Schemas.Marketplace) -> String {
        switch marketplace.value1 {
        case .ebay: "eBay"
        case .depop: "Depop"
        case .poshmark: "Poshmark"
        case .mercari: "Mercari"
        case .vinted: "Vinted"
        case nil: marketplace.value2 ?? "the marketplace"
        }
    }
}

extension StatusTone {
    init(_ tone: Components.Schemas.StatusTone) {
        switch tone.value1 {
        case .success: self = .success
        case .inProgress: self = .inProgress
        case .checking: self = .checking
        case .failed: self = .failed
        case .actionNeeded: self = .actionNeeded
        case .neutral, nil: self = .neutral
        }
    }
}

/// A card ruled off from the next one, or plain.
private struct RuledCard: ViewModifier {
    let ruled: Bool

    func body(content: Content) -> some View {
        if ruled {
            content.cardStyle(.ruled)
        } else {
            content
        }
    }
}

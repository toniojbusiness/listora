import APIClient
import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// One sale: what sold, where, and for how much; each fee (estimated until the marketplace
/// reports it); the payout, profit, and ROI; for a client's item, the split of what is left
/// between the seller and the client; the delist on every other marketplace, exactly as
/// the server words it; and the steps the sale's status allows, led by the order's own: Pack, then
/// Already Shipped, with one tap each and an undo. After a cancel or return it asks whether to
/// relist, and relists only where the seller chooses. With Pack check on, the order's label and
/// sticker can be scanned from here to check them, and a packed order says when and how.
struct SaleDetailView: View {
    @State private var model: SaleDetailModel
    /// The sale's package, while Pack check is on.
    @State private var package: SalePackModel?
    @State private var confirming: Components.Schemas.KnownSaleAction?
    @State private var packing: Packing?
    /// Edit, open on the sale as it is.
    @State private var editing: SaleEditModel?
    private let makeEdit: @MainActor (Sale) -> SaleEditModel
    private let phoneProgress: (any PhoneWorkProgressSource)?
    private let packScreen: (@MainActor (SalePackOrder, @escaping @MainActor () -> Void) -> AnyView)?
    /// The split of the sale's client items, when the app has consignment money.
    private let saleSplit: SaleSplitEntry?

    init(environment: SalesEnvironment, saleID: String) {
        _model = State(initialValue: environment.makeDetailModel(saleID: saleID))
        _package = State(initialValue: environment.makePackModel(saleID: saleID))
        makeEdit = environment.makeEditModel(sale:)
        phoneProgress = environment.phoneProgress
        packScreen = environment.salePacking?.packScreen
        saleSplit = environment.saleSplit
    }

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle("Sale")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Edit corrects the sale's figures while it stands and Listora can be reached.
                if let sale = model.sale, model.canEdit {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Edit") { editing = makeEdit(sale) }
                            .accessibilityIdentifier("sale.edit")
                    }
                }
            }
            .sheet(item: $editing) { edit in
                SaleEditView(model: edit) { _ in Task { await model.load() } }
            }
            .task {
                await model.load()
                await package?.load()
                await model.followChanges()
            }
            .refreshable {
                await model.load()
                await package?.load()
            }
            .removalConfirmation(for: $confirming, asking: SaleRemovals.takingBack) { action, _ in
                Task { await model.perform(action == .cancel ? .cancel : .recordReturn) }
            }
            .fullScreenCover(item: $packing) { packing in
                packScreen?(packing.order) {
                    self.packing = nil
                    Task {
                        await package?.load()
                        await model.load()
                    }
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading where model.sale == nil:
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    SkeletonBlock(width: 220, height: 22)
                    SkeletonRow().cardStyle()
                    SkeletonRow().cardStyle()
                }
                .padding(Spacing.md)
            }
            .scrollDisabled(true)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading sale")
        case let .failed(message) where model.sale == nil:
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Sale unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        default:
            if let sale = model.sale {
                details(of: sale)
            }
        }
    }

    /// Said while the sale shown is the copy saved on this device (docs/features/offline.md).
    @ViewBuilder
    private var savedCopyBanner: some View {
        if let copy = model.savedCopy {
            Banner(
                SavedCopy.title,
                message: copy.message(),
                tone: .neutral,
                systemImage: SavedCopy.systemImage,
                action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                identifier: "sale.savedCopy",
            )
        }
    }

    /// The sale's money and, under it, its split with a client. The split sets its own space
    /// above itself and takes none for a sale with no client's item, so the two share a stack
    /// with no spacing of its own.
    private func money(of sale: Sale) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            MoneySection(sale: sale, isSplitWithClient: saleSplit != nil && sale.hasClientItem)
            // Whose the figures above are: the shop's, or the ones she corrected.
            if let note = SaleFigureWords.note(for: sale) {
                Text(note)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Spacing.sm)
                    .accessibilityIdentifier("sale.figures")
            }
            if let saleSplit {
                // Typing the site's payout there changes the sale's own fees, shown above.
                saleSplit.section(SaleSplitRequest(sale: sale)) {
                    Task { await model.load() }
                }
            }
        }
    }

    private func details(of sale: Sale) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                SaleHeader(sale: sale)
                savedCopyBanner
                if let notice = model.notice {
                    Banner(
                        "That didn't go through",
                        message: notice,
                        tone: .failed,
                        onDismiss: { model.notice = nil },
                        identifier: "sale.notice",
                    )
                    .transition(.rise)
                }
                if let packed = package?.packedOrder {
                    PackageSection(order: packed) { packing = Packing(order: packed) }
                }
                ForEach(sale.doubleSales, id: \.taskId) { double in
                    Banner(double.title, message: double.steps.joined(separator: " "), tone: .actionNeeded)
                }
                if sale.items.contains(where: { $0.relist != nil }) {
                    RelistSection(sale: sale, model: model)
                }
                if !sale.delistRuns.isEmpty {
                    DelistSection(sale: sale, phoneProgress: phoneProgress?.progress ?? [])
                }
                money(of: sale)
                if sale.items.count > 1 {
                    ItemsSection(sale: sale)
                }
                if let explanation = model.explanation {
                    FoundSection(explanation: explanation)
                    let history = SaleFigureWords.history(of: explanation, sale: sale)
                    if !history.isEmpty {
                        SaleHistorySection(entries: history)
                    }
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
            .motion(value: model.notice)
        }
        .toast($model.toast)
        .bottomActionBar {
            if !sale.knownActions.isEmpty || sale.fulfillment?.steps.isEmpty == false {
                actions(for: sale)
            }
        }
    }

    /// The main next step full width; the others as text buttons below.
    private func actions(for sale: Sale) -> some View {
        let steps = SaleSteps(
            actions: sale.knownActions,
            order: sale.fulfillment?.steps ?? [],
            package: package?.state,
        )
        return VStack(spacing: Spacing.xs) {
            if let primary = steps.primary {
                stepButton(primary, of: sale)
                    .buttonStyle(.listoraPrimary)
            }
            FlowLayout(spacing: Spacing.sm, lineSpacing: Spacing.xs) {
                ForEach(steps.others, id: \.self) { step in
                    stepButton(step, of: sale)
                        .buttonStyle(.listora(step == .sale(.cancel) ? .destructiveText : .tertiary, size: .compact))
                }
            }
        }
        .disabled(model.isSending)
    }

    @ViewBuilder
    private func stepButton(_ step: SaleStep, of sale: Sale) -> some View {
        switch step {
        case let .order(step):
            Button(Self.title(of: step), systemImage: Self.systemImage(of: step)) {
                Task {
                    await model.take(step)
                    await package?.load()
                }
            }
            .loading(model.takingStep == step)
            .accessibilityLabel(step.label(for: sale.title))
            .accessibilityIdentifier("sale.action.\(step.rawValue)")
        case .scan:
            Button("Scan to check", systemImage: "barcode.viewfinder") { Task { await startPacking() } }
                .accessibilityIdentifier("sale.action.scan")
        case let .sale(action):
            actionButton(action)
        }
    }

    /// An undo says of what, since the two are on one screen in turn.
    private static func title(of step: OrderStep) -> String {
        switch step {
        case .pack, .ship: step.title
        case .undoPack: "Undo packed"
        case .undoShip: "Undo shipped"
        }
    }

    private static func systemImage(of step: OrderStep) -> String {
        switch step {
        case .pack: "shippingbox"
        case .ship: "checkmark"
        case .undoPack, .undoShip: "arrow.uturn.backward"
        }
    }

    /// Opens Pack check's flow for this order; a package that couldn't load is read again first.
    private func startPacking() async {
        if package?.orderToPack == nil {
            await package?.load()
        }
        switch package?.state {
        case let .loaded(order)?:
            packing = Packing(order: order)
        case let .failed(message)?:
            model.notice = message
        case .loading?, .none?, nil:
            break
        }
    }

    @ViewBuilder
    private func actionButton(_ action: Components.Schemas.KnownSaleAction) -> some View {
        switch action {
        case .confirm:
            Button("Confirm sale", systemImage: "checkmark") { Task { await model.perform(.confirm) } }
                .accessibilityIdentifier("sale.action.confirm")
        case .markShipped:
            Button("Already Shipped", systemImage: "checkmark") {
                Task { await model.perform(.markShipped(labelCostCents: nil)) }
            }
            .accessibilityIdentifier("sale.action.markShipped")
        case .cancel:
            Button("Cancel sale", systemImage: "xmark") { confirming = .cancel }
                .accessibilityIdentifier("sale.action.cancel")
        case .recordReturn:
            Button("Record return", systemImage: "arrow.uturn.backward") { confirming = .recordReturn }
                .accessibilityIdentifier("sale.action.recordReturn")
        }
    }
}

/// What sold, where, when, and for how much.
private struct SaleHeader: View {
    let sale: Sale

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
                Text(sale.title)
                    .font(Typography.title)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                Text(SaleFormatting.money(sale.salePrice))
                    .font(Typography.price)
                    .foregroundStyle(Palette.brand)
            }
            HStack(spacing: Spacing.xs) {
                Text("Sold on \(sale.marketplace.name) · \(SaleFormatting.day(sale.soldAt))")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityIdentifier("sale.soldOn")
                StatusBadge(sale.status.label, tone: sale.status.tone, showsIcon: false)
                    .accessibilityIdentifier("sale.status")
                if let order = sale.fulfillment?.statusDisplay {
                    StatusBadge(order.label, tone: StatusTone(order.tone), showsIcon: false)
                        .accessibilityIdentifier("sale.fulfillment")
                }
            }
            if let findIt {
                Label(findIt, systemImage: "archivebox")
                    .font(Typography.emphasis)
                    .foregroundStyle(Palette.textPrimary)
                    .padding(.top, Spacing.xxs)
                    .accessibilityIdentifier("sale.findIt")
            }
        }
    }

    /// "Find it: bin B-12" while the order still has to ship (docs/features/storage-bins.md).
    private var findIt: String? {
        switch sale.status.value1 {
        case .detected, .confirmed:
            BinCode.findIt(sale.items.map { $0.storageLocation?.code })
        case .shipped, .canceled, .returned, nil:
            nil
        }
    }
}

/// The order being packed, for the packing flow's cover.
private struct Packing: Identifiable {
    let id = UUID()
    let order: SalePackOrder
}

/// Which sale a split is asked for, and what changes when the sale does.
public struct SaleSplitRequest: Hashable, Sendable {
    public let saleID: String
    /// Changes whenever the sale does (its status, its last change), so the split is read again.
    public let revision: String
    /// One of the sale's items carries a client's code, so a split is expected.
    public let hasClientItem: Bool

    init(sale: Sale) {
        saleID = sale.id
        hasClientItem = sale.hasClientItem
        revision = "\(sale.status.value1?.rawValue ?? sale.status.value2 ?? "")@\(sale.updatedAt.timeIntervalSince1970)"
    }
}

/// The split of a sale's client items between the seller and the client, drawn under the sale's
/// money. It is another feature's (consignment money), handed over by `AppDependencies`, since a
/// feature never imports another; without it the sale's screen shows no split.
@MainActor
public struct SaleSplitEntry {
    /// The section for a sale; it draws nothing for a sale with no client's item. `onChanged`
    /// runs after the seller changed what the sale's own fees are (the payout the site showed).
    let section: @MainActor (SaleSplitRequest, @escaping @MainActor () -> Void) -> AnyView

    public init(
        section: @escaping @MainActor (SaleSplitRequest, @escaping @MainActor () -> Void) -> AnyView,
    ) {
        self.section = section
    }
}

extension Sale {
    /// One of the sale's items is a client's: it carries the client's code.
    var hasClientItem: Bool {
        items.contains { $0.clientCode != nil }
    }

    /// What a Sales row calls the sale's profit: "Profit", or "Before split" for a sale with a
    /// client's item, whose profit is the whole sale's and not yet what the seller keeps; each
    /// with "Est." while the fees are an estimate.
    var profitWord: String {
        switch (hasClientItem, feesEstimated == true) {
        case (false, false): "Profit"
        case (false, true): "Est. profit"
        case (true, false): "Before split"
        case (true, true): "Est. before split"
        }
    }
}

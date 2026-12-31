import APIClient
import Core
import DesignSystem
import SwiftUI

/// The app's home: the sold orders to pack and to ship, each with its buttons; the listings a sale
/// left for sale elsewhere, apart from them; what else needs the seller, most urgent first, each
/// card with one action that opens the right screen; and how this week's sales compare with last week's. It reads the
/// server each time it appears (back from a card's screen, a tab switch, the app coming to the
/// front), after a sync, and on pull to refresh, which syncs the marketplaces too, so finished
/// work drops off.
public struct TodayView<Settings: View>: View {
    private let environment: TodayEnvironment
    private let onOpenDrafts: @MainActor () -> Void
    private let onAddItem: (@MainActor () -> Void)?
    private let settings: Settings
    @State private var model: TodayModel
    @State private var path: [TodayDestination] = []
    @State private var summarySettings: SummarySettingsModel?
    /// The task an issue waits on, open over Today.
    @State private var openTask: IssueTask?
    /// Whether the app went to the background since Today last loaded, so coming back reloads it
    /// (the launch's own activation is the screen's first load, not a second one).
    @State private var leftForeground = false
    @Environment(\.scenePhase) private var scenePhase

    /// `onOpenDrafts` shows the drafts, which live in another tab, as `onAddItem` opens Add (the
    /// caught-up screen's action); `settings` is the header's button that opens Settings.
    public init(
        environment: TodayEnvironment,
        onOpenDrafts: @escaping @MainActor () -> Void,
        onAddItem: (@MainActor () -> Void)? = nil,
        @ViewBuilder settings: () -> Settings,
    ) {
        self.environment = environment
        self.onOpenDrafts = onOpenDrafts
        self.onAddItem = onAddItem
        self.settings = settings()
        _model = State(initialValue: environment.makeModel())
    }

    public var body: some View {
        NavigationStack(path: $path) {
            content
                .background(Palette.background)
                .toast($model.toast)
                .navigationTitle("Today")
                .toolbar {
                    if model.phase != .signedOut, let scanButton = environment.scanButton {
                        ToolbarItem(placement: .topBarLeading) { scanButton() }
                    }
                    if model.phase != .signedOut, let syncButton = environment.syncButton {
                        ToolbarItem(placement: .topBarTrailing) { syncButton() }
                    }
                    if model.phase != .signedOut {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button {
                                summarySettings = environment.makeSettingsModel()
                            } label: {
                                Label("Morning summary", systemImage: "bell")
                            }
                            .accessibilityIdentifier("today.summarySettings")
                        }
                    }
                    ToolbarItem(placement: .topBarTrailing) { settings }
                }
                .navigationDestination(for: TodayDestination.self) { destination in
                    switch destination {
                    case let .item(id): environment.itemDestination(id)
                    case let .sale(id): environment.saleDestination(id)
                    case .marketplaces: environment.marketplacesDestination()
                    case let .pickups(clientID): environment.pickupsDestination?(clientID)
                    // Opened in its own tab, never pushed here.
                    case .drafts: EmptyView()
                    }
                }
                // Runs each time the screen appears, including back from a card's screen.
                .task { await model.load() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background {
                        leftForeground = true
                    } else if phase == .active, leftForeground {
                        leftForeground = false
                        Task { await model.load() }
                    }
                }
                // A sync that ended may have found sales, offers, or listings.
                .onChange(of: environment.sync?.isSyncing ?? false) { _, syncing in
                    if !syncing {
                        Task { await model.load() }
                    }
                }
                .sheet(item: $summarySettings) { model in
                    SummarySettingsView(model: model)
                }
                .sheet(item: $openTask, onDismiss: { Task { await model.load() } }, content: { task in
                    environment.taskDestination?(task.itemID, task.id) { openTask = nil }
                })
        }
    }

    private var content: some View {
        phaseContent.motion(value: model.phase)
    }

    @ViewBuilder
    private var phaseContent: some View {
        switch model.phase {
        case .loading:
            loading
        case .signedOut:
            EmptyStateView(
                systemImage: "sun.max",
                title: "Sign in to see your day",
                message: "Today shows what needs you, like what to ship and which listings to end, "
                    + "and how this week's sales are going.",
                action: .init("Sign in", systemImage: "person.crop.circle", handler: environment.onSignIn),
            )
            .accessibilityIdentifier("today.signedOut")
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Today is unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .loaded:
            // A saved copy says so above the day, so it is never the bare caught-up screen.
            if model.isCaughtUp, model.orders?.completed.isEmpty != false,
               model.money?.hasSales != true, model.savedCopy == nil
            {
                EmptyStateView(
                    systemImage: "checkmark.circle",
                    tone: .success,
                    title: "You're all caught up",
                    message: "Nothing needs you right now. Orders to pack and ship, and anything else "
                        + "that needs you, show up here.",
                    action: onAddItem.map { .init("Add an item", systemImage: "camera.fill", handler: $0) },
                )
                .refreshable { await refresh() }
                .accessibilityIdentifier("today.caughtUp")
            } else {
                summary
            }
        }
    }

    /// Shaped like the cards: a photo, two lines, and the action button.
    private var loading: some View {
        SkeletonList(count: 3, label: "Loading today") {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                SkeletonRow()
                SkeletonBlock(height: Layout.buttonHeight, cornerRadius: Radius.medium)
            }
            .tagStyle()
        }
    }

    private var summary: some View {
        ScrollView {
            // Not lazy: the day is a handful of cards, all on one string (DayString), which made
            // the string one tall lazy item; once scrolled, its lazy layout never settled and the
            // screen kept re-laying out every frame (October 2026, Xcode 26 and 27).
            VStack(alignment: .leading, spacing: Spacing.lg) {
                if let copy = model.savedCopy {
                    Banner(
                        SavedCopy.title,
                        message: copy.message(),
                        tone: .neutral,
                        systemImage: SavedCopy.systemImage,
                        action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                        identifier: "today.savedCopy",
                    )
                }
                if model.needed == 0 {
                    CaughtUpCard()
                } else {
                    Text(model.needed == 1 ? "1 thing needs you" : "\(model.needed) things need you")
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityIdentifier("today.count")
                }
                if !model.issues.isEmpty {
                    // First: a listing still for sale can sell a second time while she packs.
                    TodayIssuesSection(issues: model.issues, retrying: model.retrying, act: settle)
                }
                openOrders
                if !model.cards.isEmpty {
                    DayString {
                        ForEach(model.cards) { card in
                            TodayCardView(card: card, onAction: open)
                                .transition(.opacity.combined(with: .move(edge: .leading)))
                        }
                    }
                }
                if let completed = model.orders?.completed, !completed.isEmpty {
                    TodayCompletedSection(orders: completed, running: model.running, open: open, take: take)
                }
                if let money = model.money, money.hasSales {
                    MoneySummaryView(money: money)
                        .padding(.top, Spacing.xs)
                }
            }
            .motion(value: model.cards.map(\.id))
            .motion(value: model.orders)
            .motion(value: model.issues)
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await refresh() }
    }

    /// To Pack and To Ship; a section with no order in it is left out.
    @ViewBuilder
    private var openOrders: some View {
        if let orders = model.orders {
            if !orders.toPack.isEmpty {
                TodayOrderSection(
                    title: "To Pack", orders: orders.toPack, identifier: "toPack",
                    running: model.running, open: open, take: take,
                )
            }
            if !orders.toShip.isEmpty {
                TodayOrderSection(
                    title: "To Ship", orders: orders.toShip, identifier: "toShip",
                    running: model.running, open: open, take: take,
                )
            }
        }
    }

    private func open(_ order: TodayOrderContent) {
        open(.sale(id: order.saleID))
    }

    private func take(_ step: OrderStep, _ order: TodayOrderContent) {
        Task { await model.take(step, saleID: order.saleID, name: order.name) }
    }

    /// An issue's one button: Retry here, the task over Today, or the item.
    private func settle(_ issue: TodayIssueContent) {
        switch issue.action {
        case let .retry(operationID):
            Task { await model.retry(issue, operationID: operationID) }
        case let .openTask(taskID) where environment.taskDestination != nil:
            openTask = IssueTask(id: taskID, itemID: issue.itemID)
        case .openTask, .openItem:
            open(.item(id: issue.itemID))
        }
    }

    /// A pull to refresh syncs the marketplaces too (docs/features/sync.md).
    private func refresh() async {
        await environment.sync?.syncNow()
        await model.load()
    }

    private func open(_ destination: TodayDestination) {
        switch destination {
        case .drafts: onOpenDrafts()
        case .item, .sale, .marketplaces, .pickups: path.append(destination)
        }
    }
}

/// The task of a marketplace issue, and its item.
private struct IssueTask: Identifiable {
    let id: String
    let itemID: String
}

/// The day's cards threaded on one string, most urgent first: the string runs down through every
/// card's eyelet, showing between the cards and through the holes, so the day reads as one loop.
private struct DayString<Cards: View>: View {
    @ViewBuilder let cards: Cards

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.lg) {
            cards
        }
        .background(alignment: .leading) {
            ThreadSegment()
                .stroke(Palette.thread, style: Thread.stroke(.taut))
                .frame(width: Thread.width)
                .padding(.leading, TagMetrics.eyeletInset - Thread.width / 2)
                .accessibilityHidden(true)
        }
    }
}

/// Shown above the money summary when nothing needs the seller.
private struct CaughtUpCard: View {
    var body: some View {
        HStack(spacing: Spacing.sm) {
            StampMark(systemImage: "checkmark", tone: .success)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text("You're all caught up")
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                Text("Nothing needs you right now.")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
            }
        }
        .cardStyle(.tinted(.success))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("today.caughtUp")
    }
}

extension SummarySettingsModel: Identifiable {
    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }
}

extension TodayView where Settings == EmptyView {
    /// Today without a Settings button.
    public init(environment: TodayEnvironment, onOpenDrafts: @escaping @MainActor () -> Void) {
        self.init(environment: environment, onOpenDrafts: onOpenDrafts) { EmptyView() }
    }
}

#Preview {
    TodayView(environment: .preview) {}
}

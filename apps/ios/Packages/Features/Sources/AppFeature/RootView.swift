import AddItemFeature
import APIClient
import Core
import DesignSystem
import InventoryFeature
import MarketplaceLinkingFeature
import MarketplacesFeature
import PhoneExecutionFeature
import SalesFeature
import SettingsFeature
import SignInFeature
import SwiftUI
import SyncFeature
import TasksFeature
import TodayFeature

/// The app's root: the welcome and sign-in screens while nobody is signed in, and once someone is,
/// one tab per top-level area, and Settings over them, opened from the seller's avatar in the Today
/// and Sales headers. A narrow window (an iPhone) has the tab rail under the tabs; a wide one (an
/// iPad) has a sidebar beside them instead, which also lists the clients (``ShellView``). The
/// session ending anywhere (sign-out, a `401`, a refresh the pool refuses, expiry) brings the
/// sign-in back. While a marketplace connection needs attention, Inventory shows the connection
/// banner, which opens Marketplaces in Settings, and the avatar has a dot.
public struct RootView: View {
    private let dependencies: AppDependencies
    @State private var shell: ShellSelection
    @State private var settingsPath: [SettingsDestination] = []
    @State private var showsSettings = false
    /// What to open once the first-run guide has closed (a sheet cannot open while it closes).
    @State private var afterGettingStarted: [SettingsDestination]?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(dependencies: AppDependencies, initialTab: AppTab = .today) {
        BrandAppearance.install()
        // A removal the seller confirmed sends the word she typed with its requests.
        RemovalConfirmation.whenConfirmed = { word, removal in TypedRemoval.confirmed(with: word, removal) }
        self.dependencies = dependencies
        _shell = State(initialValue: ShellSelection(tab: initialTab))
    }

    public var body: some View {
        ZStack {
            if dependencies.signIn.isSignedIn {
                tabs
                    .transition(.opacity)
            } else {
                SignInFlowView(model: dependencies.signIn)
                    .transition(.opacity)
            }
        }
        .animation(Motion.animation(Motion.standard, reduceMotion: reduceMotion), value: dependencies.signIn.isSignedIn)
        .solidBarEdges()
        .background { WindowTapCounter { [meter = dependencies.interactionMeter] in meter.recordTap() } }
        .onChange(of: scenePhase, initial: true) { _, phase in
            dependencies.interactionMeter.setAppActive(phase == .active)
            if phase == .active {
                dependencies.signIn.refresh()
            }
        }
        // The first-run guide follows the session from launch, so it shows after a sign-in only.
        .onChange(of: dependencies.signIn.isSignedIn, initial: true) { _, signedIn in
            dependencies.gettingStarted.signedInChanged(signedIn)
            if !signedIn {
                dependencies.inventory.signedOut()
            }
        }
        .fullScreenCover(
            isPresented: Bindable(dependencies.gettingStarted).isPresented,
            onDismiss: {
                if let path = afterGettingStarted {
                    afterGettingStarted = nil
                    openSettings(at: path)
                }
            },
            content: { gettingStarted },
        )
        .onChange(of: dependencies.signIn.isSignedIn) { _, signedIn in
            // The next person (or the same one, again) starts on Today with nothing open.
            if !signedIn {
                showsSettings = false
                dependencies.stickerScanning.opening = nil
                dependencies.inventory.failedPosts.signedOut()
                settingsPath = []
                shell = ShellSelection()
                dependencies.settings.profile.signedOut()
                dependencies.settings.invites.signedOut()
                dependencies.sync.signedOut()
                dependencies.packCheck.stickerSize.signedOut()
                dependencies.business.signedOut()
            }
        }
        // The avatar in the headers shows the seller's own initials or photo.
        .task(id: dependencies.signIn.stage.signedInEmail) {
            if dependencies.signIn.stage.signedInEmail != nil {
                await dependencies.settings.profile.load()
            }
        }
        .task { await dependencies.signIn.follow() }
        // An invite link (`listora://invite/<code>`) opens the sign-up with its code, and the link
        // on an item's sticker (`listora://item/<SKU>`, read by the Camera) opens the item.
        .onOpenURL { url in
            if let code = InviteLink.code(in: url) {
                dependencies.signIn.openInvite(code: code)
            } else if let sku = StickerScan.itemSKU(in: url), dependencies.signIn.isSignedIn {
                showsSettings = false
                dependencies.stickerScanning.open(.item(sku: sku))
            }
        }
        // List it now, after saving an item: the item in Inventory, with List everywhere open.
        .onAppear {
            dependencies.addItem.onListItem = { itemID in
                dependencies.inventory.listItem(id: itemID)
                shell.show(.inventory)
            }
        }
        .task { dependencies.startBackgroundWork() }
    }

    private var tabs: some View {
        ShellView(
            selection: $shell,
            clients: dependencies.business.clients,
            profile: SidebarProfile(
                name: dependencies.settings.profile.title,
                initials: dependencies.settings.profile.initials,
                photo: dependencies.settings.profile.photo,
                needsAttention: dependencies.marketplaces.attention != nil,
            ),
            badge: badgeCount(for:),
            onOpenSettings: { openSettings() },
            overScreens: AnyView(dependencies.packCheck.stickerSavedNote()),
            screen: { tab in
                screen(for: tab)
                    // What the marketplace sync is doing, where the seller syncs.
                    .overlay(alignment: .bottom) {
                        if tab == .today || tab == .sales {
                            SyncIndicator(model: dependencies.sync)
                        }
                    }
            },
        )
        .tint(Palette.brand.color)
        // Save sticker, from a list: the first save's question and the folder picker.
        .modifier(dependencies.packCheck.stickerSaveHost())
        // Deleting the account keeps its result on screen; closing Settings then shows the sign-in.
        // Settings holds whole screens (Money, Pickups, Backup, Client updates), so in a wide
        // window (an iPad's) it opens as a page, not the small form a sheet is by default there.
        .sheet(isPresented: $showsSettings, onDismiss: { dependencies.signIn.finishSignOut() }, content: {
            settings.presentationSizing(.page)
        })
        // Scan a sticker opens the item or the bin on its own page, over whichever tab is showing.
        .sheet(item: Bindable(dependencies.stickerScanning).opening) { opening in
            dependencies.stickerScanScreen(opening).presentationSizing(.page)
        }
        // A listing that did not go through opens its details by itself, over whichever tab is
        // showing; several at once open one short list (docs/features/failed-posts.md).
        .sheet(item: Bindable(dependencies.inventory.failedPosts).presentation) { presentation in
            dependencies.inventory
                .failedPostsScreen(presentation) { dependencies.inventory.failedPosts.presentation = nil }
                .presentationSizing(.page)
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            if phase == .active {
                Task { await dependencies.marketplaces.refreshAttention() }
                Task { await dependencies.inventory.attention.refresh() }
                Task { await dependencies.features.refresh() }
                Task { await dependencies.packCheck.stickerSize.refresh() }
            } else if phase == .background {
                PhoneBackgroundWork.schedule()
            }
        }
        // While the app is open, the phone runs the marketplace work waiting for it (a sale's
        // delists among it) at once, and again whenever Listora says, so work queued or due
        // meanwhile (a check tried again) starts within seconds.
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            await dependencies.phone.runner.follow()
        }
        // One sync of the marketplaces when the app opens; after that only on Sync now or a pull
        // to refresh, never on a timer (docs/features/sync.md).
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            await dependencies.sync.syncOnOpen()
        }
        .onReceive(NotificationCenter.default.publisher(for: TaskNotificationRouter.openTasks)) { _ in
            shell.show(.tasks)
        }
        // The badge follows the server while the app is open, and when it comes back.
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            await dependencies.tasks.inbox.follow()
        }
        // A listing that fails while the app is open is noticed within seconds.
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            await dependencies.inventory.failedPosts.follow()
        }
        // The consignment features load what the shell shows of them (the sidebar's clients)
        // when the app opens, and again when it comes back.
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            await dependencies.business.refresh()
        }
    }

    /// Tasks counts the open tasks, Inventory the items that need the seller.
    private func badgeCount(for tab: AppTab) -> Int {
        switch tab {
        case .tasks: dependencies.tasks.inbox.openCount
        case .inventory: dependencies.inventory.attention.total
        case .today, .addItem, .sales: 0
        }
    }

    @ViewBuilder
    private func screen(for tab: AppTab) -> some View {
        switch tab {
        case .today:
            TodayView(
                environment: dependencies.today,
                onOpenDrafts: {
                    // The Add Item tab lists this iPhone's drafts; the server's others are in Inventory.
                    if dependencies.addItem.hasDrafts {
                        shell.show(.addItem)
                    } else {
                        dependencies.inventory.showDrafts()
                        shell.show(.inventory)
                    }
                },
                onAddItem: { shell.show(.addItem) },
                settings: { settingsButton },
            )
        case .inventory:
            InventoryView(
                environment: dependencies.inventory,
                onAddItem: { shell.show(.addItem) },
                header: {
                    ConnectionAttentionBanner(model: dependencies.marketplaces) {
                        openSettings(at: [.marketplaces])
                    }
                },
            )
        case .sales:
            SalesView(
                environment: dependencies.sales,
                onOpenInventory: { shell.show(.inventory) },
                settings: { settingsButton },
            )
        case .addItem:
            AddItemView(environment: dependencies.addItem)
        case .tasks:
            TasksView(environment: dependencies.tasks)
        }
    }
}

extension RootView {
    private var settingsButton: some View {
        ProfileButton(
            initials: dependencies.settings.profile.initials,
            photo: dependencies.settings.profile.photo,
            needsAttention: dependencies.marketplaces.attention != nil,
        ) {
            openSettings()
        }
    }

    private func openSettings(at path: [SettingsDestination] = []) {
        settingsPath = path
        showsSettings = true
    }

    /// The first-run guide; each of its ways out ends it for good.
    private var gettingStarted: some View {
        let guide = dependencies.gettingStarted
        return GettingStartedView(
            onLinkAccounts: {
                afterGettingStarted = [.linkAccounts]
                guide.finish()
            },
            onAddItem: {
                guide.finish()
                shell.show(.addItem)
            },
            onSkip: { guide.finish() },
        )
    }

    /// Settings > Listing refresh, only while refresh passed live somewhere (verified-features.md).
    private var listingRefreshScreen: (@MainActor () -> AnyView)? {
        guard let screen = dependencies.inventory.refreshSettingsScreen() else { return nil }
        return { screen }
    }

    /// Settings > Price drops, only while price drops passed live somewhere (price-drops.md).
    private var priceDropsScreen: (@MainActor () -> AnyView)? {
        guard let screen = dependencies.inventory.priceDropsScreen() else { return nil }
        return { screen }
    }

    private var settings: some View {
        SettingsView(
            content: SettingsContent(
                configuration: dependencies.configuration,
                version: dependencies.version,
                installationID: dependencies.linkAccounts.installationID,
                serverAddress: dependencies.serverAddress(),
            ),
            profile: dependencies.settings.profile,
            account: dependencies.signIn.stage.signedInEmail.map { email in
                SettingsAccount(email: email) { dependencies.signIn.signOut() }
            },
            accountDeletion: dependencies.settings.accountDeletion,
            invites: dependencies.settings.invites,
            descriptionStyle: dependencies.settings.descriptionStyle,
            screens: SettingsScreens(
                linkAccounts: { AnyView(LinkAccountsView(model: dependencies.linkAccounts)) },
                marketplaces: { AnyView(MarketplacesView(model: dependencies.marketplaces)) },
                imports: { dependencies.importsScreen() },
                listingRefresh: listingRefreshScreen,
                priceDrops: priceDropsScreen,
                notifications: {
                    AnyView(NotificationSettingsView(
                        today: dependencies.today,
                        saleEmails: dependencies.settings.saleEmails,
                    ))
                },
                saleEmails: { AnyView(SaleEmailsView(model: dependencies.settings.saleEmails)) },
                packCheck: { AnyView(dependencies.packCheck.settingsScreen()) },
                storageBins: { AnyView(dependencies.packCheck.binsScreen()) },
                stickers: { AnyView(dependencies.packCheck.stickerSettingsScreen()) },
                business: dependencies.business.screens,
            ),
            features: dependencies.features,
            marketplacesSummary: dependencies.marketplaces.healthLine.map {
                SettingsSummary($0.text, needsAttention: $0.needsAttention)
            },
            saleEmailsSummary: dependencies.marketplaces.saleForwarding.map { SettingsSummary($0.statusLabel) },
            path: $settingsPath,
            onDone: { showsSettings = false },
        )
    }
}

#Preview {
    // swiftlint:disable:next force_try
    let configuration = try! AppConfiguration(
        environment: .dev,
        apiBaseURL: URL(string: "http://127.0.0.1:3000")!,
        appGroupIdentifier: "group.com.listora.app.dev",
    )
    RootView(dependencies: AppDependencies(
        configuration: configuration,
        version: AppVersion(marketing: "1.0", build: "1"),
        dataDirectory: URL.temporaryDirectory.appending(path: "ListoraPreview"),
        accessGrantStorage: InMemoryAccessGrantStorage(),
    ))
}

import AddItemFeature
import APIClient
import Core
import Foundation
import InventoryFeature
import MarketplaceLinkingFeature
import MarketplacesFeature
import PackCheckFeature
import PhoneExecutionFeature
import PhotoSignalsFeature
import ReviewFeature
import SalesFeature
import SettingsFeature
import SignInFeature
import SwiftUI
import SyncFeature
import TagReadingFeature
import TasksFeature
import TodayFeature
import VoiceInputFeature

/// Everything the app's features need, built once at launch.
@MainActor
public struct AppDependencies {
    public let configuration: AppConfiguration
    /// Where the API is now: a build that finds its server (docs/features/server-discovery.md)
    /// can be moved to another while it runs, so this is asked each time, never kept.
    let serverAddress: @Sendable () -> URL
    public let version: AppVersion
    /// The signed-in session, kept in the App Group's keychain access group, where the Share
    /// Extension reads it too.
    public let accessTokens: AccessTokenStore
    public let apiClient: APIClient
    /// Reads text and barcodes on tag photos on the device, for the capture flow to upload.
    public let tagReader: any TagReader = VisionTagReader()
    /// Measures each new item's active interaction time and taps, from the first photo to the
    /// saved item. The root view feeds it the app's taps and foreground state.
    public let interactionMeter: InteractionMeter
    /// Analysis progress, review, cost, price, and saving a new item.
    public let review: ReviewEnvironment
    /// Drafts and the photo upload queue.
    public let addItem: AddItemEnvironment
    /// The inventory, item, and listing screens.
    public let inventory: InventoryEnvironment
    /// The Sales tab, "Mark as sold", and each sale's screen.
    public let sales: SalesEnvironment
    /// The task inbox, its badge, and the urgent tasks' reminders.
    public let tasks: TasksEnvironment
    /// The Today screen, whose cards open the item and marketplace screens.
    public let today: TodayEnvironment
    /// The session and the sign-in screens, the root while nobody is signed in: the local API's dev
    /// driver in Dev builds, otherwise the environment's Cognito user pool, with an emailed code.
    public let signIn: SignInModel
    /// The seller's profile, the sale emails, and deleting the account (Settings).
    public let settings: SettingsModels
    /// The Marketplaces screen (in Settings): connection status and connecting eBay.
    public let marketplaces: MarketplacesModel
    /// Link accounts: sign in on Poshmark, Mercari, Depop, and eBay for Listora to automate them.
    public let linkAccounts: LinkAccountsModel
    /// The marketplace work Listora hands this phone, run in the seller's own session here
    /// (docs/features/phone-execution.md).
    public let phone: PhoneExecutionEnvironment
    /// The first-run guide, shown once after the first sign-in.
    public let gettingStarted: GettingStartedModel
    /// Pack check: the to-ship list, label scans, stickers, and slips (docs/features/pack-check.md).
    public let packCheck: PackCheckEnvironment
    /// Scan a sticker: the one scanner Today, Inventory, and a sticker's link open.
    public let stickerScanning = StickerScanning()
    /// Sync now, the pull to refresh, and the sync on opening the app, with its indicator
    /// (docs/features/sync.md).
    public let sync: SyncModel
    /// What the app shows of each marketplace: only the features that passed live
    /// (docs/features/verified-features.md).
    public let features: MarketplaceFeatures
    /// The consignment side: clients, pickups, money, backup, and client updates, as the sidebar,
    /// a client's page, and Settings > Business show them (docs/features/clients.md).
    public let business: BusinessFeatures

    public init(
        configuration: AppConfiguration,
        version: AppVersion,
        dataDirectory: URL = AddItemEnvironment.defaultDataDirectory(),
        profileDirectory: URL = FileAvatarStore.defaultDirectory(),
        listingCopyDirectory: URL = ListingCopyStore.defaultDirectory(),
        defaults: UserDefaults = .standard,
        accessGrantStorage: (any AccessGrantStorage)? = nil,
        launchOptions: DebugLaunchOptions = .none,
    ) {
        let (configuration, server) = Self.server(for: configuration, launchOptions)
        serverAddress = { server?.apiBaseURL ?? configuration.apiBaseURL }
        self.configuration = configuration
        self.version = version
        let accessGrantStorage = accessGrantStorage
            ?? KeychainAccessGrantStorage.session(accessGroup: configuration.sessionKeychainGroup)
        let interactionStorage = UserDefaultsInteractionStorage(defaults: defaults)
        if launchOptions.resetLocalData {
            Self.resetLocalData([dataDirectory, listingCopyDirectory], interactionStorage, defaults, accessGrantStorage)
        }
        let (accessTokens, signIn) = Self.session(configuration, server, accessGrantStorage, launchOptions)
        self.accessTokens = accessTokens
        self.signIn = signIn
        // A screen that finds itself signed out (its server answered 401) opens the sign-in.
        let showSignIn: @MainActor () -> Void = { signIn.showSignIn() }
        apiClient = Self.apiClient(configuration, server, accessTokens)
        interactionMeter = InteractionMeter(storage: interactionStorage)
        let listingCopy = ListingCopyStore(directory: listingCopyDirectory)
        let review = ReviewEnvironment(
            apiClient: apiClient, meter: interactionMeter, listingCopy: listingCopy,
            transcriber: Self.transcriber(for: launchOptions), defaults: defaults,
        )
        phone = Self.makePhone(apiClient, accessTokens, version, (configuration, server), signIn)
        packCheck = Self.makePackCheck(apiClient, accessTokens, phone, (configuration, launchOptions), defaults)
        sales = Self.makeSales(apiClient, accessTokens, showSignIn, phone, packCheck)
        tasks = Self.makeTasks(apiClient, accessTokens, showSignIn, phone)
        inventory = InventoryEnvironment(
            apiClient: apiClient, accessTokens: accessTokens, listingCopy: listingCopy,
            saleScreens: Self.saleScreens(sales),
            taskDestination: tasks.taskScreen(itemID:operationID:onFinished:),
            onSignIn: showSignIn, phoneWork: phone.runner,
        )
        Self.wire(inventory, review, phone, packCheck)
        features = Self.makeFeatures(apiClient, inventory, tasks)
        self.review = review
        addItem = Self.makeAddItem(
            dataDirectory, (apiClient, accessTokens), (interactionMeter, review), tagReader, launchOptions,
        )
        addItem.features = features
        addItem.comparisons = phone.comparisons
        marketplaces = Self.makeMarketplaces(apiClient, accessTokens, phone)
        linkAccounts = Self.makeLinkAccounts(apiClient, phone, configuration)
        today = Self.makeToday(apiClient, accessTokens, (inventory, sales, tasks), (marketplaces, phone), showSignIn)
        stickerScanning.attach(to: inventory, today)
        settings = SettingsModels(apiClient, accessTokens, signIn, phone, profileDirectory, launchOptions)
        sync = Self.makeSync(apiClient, accessTokens, phone, (today, sales), linkAccounts)
        Self.followChanges(of: inventory, sync, settings.imports, phone)
        gettingStarted = GettingStartedModel(defaults: defaults, showsNow: launchOptions.showsGettingStarted)
        business = Self.makeBusiness(
            (apiClient, accessTokens), showSignIn, (inventory, sales), today, (defaults, launchOptions),
        )
    }

    /// Add Item: the drafts on this iPhone, their upload queue, and the review and Scan mode they
    /// open (Scan only where the thrift scan is on, from the features the init hands it).
    private static func makeAddItem(
        _ dataDirectory: URL,
        _ session: (apiClient: APIClient, accessTokens: AccessTokenStore),
        _ shared: (meter: InteractionMeter, review: ReviewEnvironment),
        _ tagReader: any TagReader,
        _ launchOptions: DebugLaunchOptions,
    ) -> AddItemEnvironment {
        let review = shared.review
        let addItem = AddItemEnvironment(
            dataDirectory: dataDirectory, apiClient: session.apiClient, accessTokens: session.accessTokens,
            tagReader: tagReader, signalReader: VisionPhotoSignalReader(), meter: shared.meter,
            reviewDestination: { request, onFinished in AnyView(review.flow(for: request, onFinished: onFinished)) },
            batchReviewDestination: { request, onEvent in AnyView(review.batchFlow(for: request, onEvent: onEvent)) },
            fixturePhotosDirectory: launchOptions.fixturePhotosDirectory,
            fakeCameraDirectory: launchOptions.fakeCameraDirectory,
            transcriber: transcriber(for: launchOptions),
            scanHasNoSignal: launchOptions.scanHasNoSignal,
        )
        // Edit on a saved item adds photos with the Add screen's camera, library, and upload.
        review.photoAdder = PhotoAdding { [addItem] itemID, room, onFinished in
            AnyView(addItem.savedItemPhotos(itemID: itemID, room: room, onFinished: onFinished))
        }
        return addItem
    }

    /// Marketplaces: each connection's health, and where its automated steps run.
    private static func makeMarketplaces(
        _ apiClient: APIClient,
        _ accessTokens: AccessTokenStore,
        _ phone: PhoneExecutionEnvironment,
    ) -> MarketplacesModel {
        let model = MarketplacesModel(
            service: APIConnectionsService(client: apiClient.client),
            isSignedIn: { accessTokens.grant != nil },
        )
        model.phoneWork = phone.runner
        return model
    }

    /// Link accounts: the marketplaces linked by signing in. A sign-in's cookies stay on this phone
    /// too, and a sign-in link shared to the extension reaches it.
    private static func makeLinkAccounts(
        _ apiClient: APIClient,
        _ phone: PhoneExecutionEnvironment,
        _ configuration: AppConfiguration,
    ) -> LinkAccountsModel {
        LinkAccountsModel(
            service: APIMarketplaceSessionService(api: apiClient),
            sessions: phone.sessions,
            signInLinks: KeychainSignInLinkHandoff(accessGroup: configuration.sessionKeychainGroup),
            phoneWork: phone.runner,
        )
    }

    /// The Today screen, whose cards open the item, sale, and marketplace connection screens.
    private static func makeToday(
        _ apiClient: APIClient,
        _ accessTokens: AccessTokenStore,
        _ screens: (inventory: InventoryEnvironment, sales: SalesEnvironment, tasks: TasksEnvironment),
        _ shops: (marketplaces: MarketplacesModel, phone: PhoneExecutionEnvironment),
        _ showSignIn: @escaping @MainActor () -> Void,
    ) -> TodayEnvironment {
        let today = TodayEnvironment(
            apiClient: apiClient,
            accessTokens: accessTokens,
            itemDestination: { itemID in AnyView(screens.inventory.itemDetail(itemID: itemID)) },
            saleDestination: { saleID in AnyView(screens.sales.saleScreen(saleID: saleID)) },
            marketplacesDestination: { AnyView(MarketplacesView(model: shops.marketplaces)) },
            onSignIn: showSignIn,
            phoneWork: shops.phone.runner,
        )
        today.taskDestination = { itemID, taskID, onFinished in
            screens.tasks.taskScreen(itemID: itemID, taskID: taskID, onFinished: onFinished)
        }
        return today
    }

    /// The sales screens the item screen opens, from the sales feature.
    private static func saleScreens(_ sales: SalesEnvironment) -> SaleScreens {
        SaleScreens(
            markSold: { request, onRecorded in AnyView(sales.markSold(request, onRecorded: onRecorded)) },
            sale: { saleID in AnyView(sales.saleScreen(saleID: saleID)) },
        )
    }

    /// `LISTORA_RESET_LOCAL_DATA`: no drafts, no saved copy or interaction times, no marketplace
    /// sessions on the phone, signed out.
    private static func resetLocalData(
        _ directories: [URL],
        _ interactionStorage: UserDefaultsInteractionStorage,
        _ defaults: UserDefaults,
        _ accessGrantStorage: any AccessGrantStorage,
    ) {
        for directory in directories {
            try? FileManager.default.removeItem(at: directory)
        }
        interactionStorage.reset()
        KeychainMarketplaceSessionStore().reset()
        ReviewEnvironment.resetLocalData(defaults: defaults)
        AddItemEnvironment.resetLocalData(defaults: defaults)
        GettingStartedModel.resetLocalData(defaults: defaults)
        InventoryEnvironment.resetLocalData(defaults: defaults)
        SalesEnvironment.resetLocalData(defaults: defaults)
        PackCheckEnvironment.resetLocalData(defaults: defaults)
        accessGrantStorage.save(nil)
    }

    /// The microphone, or in UI tests the transcript they script (`LISTORA_VOICE_TRANSCRIPT`).
    private static func transcriber(for launchOptions: DebugLaunchOptions) -> any VoiceTranscriber {
        if let transcript = launchOptions.voiceTranscript {
            return ScriptedVoiceTranscriber(transcript: transcript, authorization: launchOptions.voicePermission)
        }
        return AppleSpeechTranscriber()
    }

    /// The background URLSession that photo uploads use; the app scene handles its events.
    public static let backgroundUploadSessionIdentifier = AddItemEnvironment.backgroundSessionIdentifier

    /// Starts work that runs whether or not a screen is visible: the photo upload queue,
    /// opening the Tasks tab from a tapped task reminder, and the marketplace work this phone
    /// runs: on a push, on background app refresh, and overnight (docs/features/phone-execution.md).
    public func startBackgroundWork() {
        addItem.start()
        let runner = phone.runner
        tasks.startNotifications { await runner.runUntilDone(.push) }
        ListoraAppDelegate.phone = phone
        Self.registerBackgroundWork(runner)
    }

    private static var backgroundWorkRegistered = false

    /// The background tasks' handlers, once (iOS refuses a second registration).
    private static func registerBackgroundWork(_ runner: PhoneRunner) {
        guard !backgroundWorkRegistered, Bundle.main.bundleURL.pathExtension == "app" else { return }
        backgroundWorkRegistered = true
        PhoneBackgroundWork.register { [weak runner] in runner }
    }

    /// Call when the system wakes the app for the upload session's events.
    public func handleBackgroundUploadEvents() async {
        await addItem.handleBackgroundSessionEvents()
    }

    /// Reads the build configuration from the bundle's Info.plist; throws when it is missing or
    /// invalid so a misconfigured build fails at launch instead of misbehaving later.
    public init(
        bundle: Bundle,
        dataDirectory: URL = AddItemEnvironment.defaultDataDirectory(),
        listingCopyDirectory: URL = ListingCopyStore.defaultDirectory(),
        defaults: UserDefaults = .standard,
        accessGrantStorage: (any AccessGrantStorage)? = nil,
        launchOptions: DebugLaunchOptions = .none,
    ) throws(ConfigurationError) {
        let info = bundle.infoDictionary ?? [:]
        try self.init(
            configuration: AppConfiguration(infoDictionary: info),
            version: AppVersion(infoDictionary: info),
            dataDirectory: dataDirectory,
            listingCopyDirectory: listingCopyDirectory,
            defaults: defaults,
            accessGrantStorage: accessGrantStorage,
            launchOptions: launchOptions,
        )
    }
}

extension AppDependencies {
    /// The inventory's screens from other features: the review, Pack check's scans, and the work
    /// this phone runs on a listing.
    private static func wire(
        _ inventory: InventoryEnvironment,
        _ review: ReviewEnvironment,
        _ phone: PhoneExecutionEnvironment,
        _ packCheck: PackCheckEnvironment,
    ) {
        packCheck.attach(to: inventory)
        packCheck.attach(to: review)
        inventory.reviewScreen = { request, onFinished in AnyView(review.flow(for: request, onFinished: onFinished)) }
        inventory.editScreen = { itemID, onFinished in AnyView(review.editor(forItem: itemID, onFinished: onFinished)) }
        review.clientItemSheet = { item in inventory.clientItemSheet?(item) }
        inventory.phoneProgress = phone.runner
        // A failed listing's details open only while nothing else is up over the app.
        inventory.failedPosts.canPresent = { !PresentedOverApp.isAnything }
    }
}

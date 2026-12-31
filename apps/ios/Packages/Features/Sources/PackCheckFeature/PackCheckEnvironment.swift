import APIClient
import Core
import Foundation
import ListoraAPI
import SwiftUI

/// Pack check (docs/features/pack-check.md): an optional mode, off until the seller turns it on
/// in Settings, that checks each package's shipping label before it ships. Built once at launch
/// by `AppDependencies`, which hands its screens to Settings, the Sales tab, and the item screen.
@MainActor
public final class PackCheckEnvironment {
    let service: any PackCheckService
    /// Storage bins (docs/features/storage-bins.md), which share Pack check's scanner and
    /// sticker printing.
    let bins: any BinsService
    /// Pulling sold items from the shelves before packing (docs/features/pack-check.md,
    /// "Pulling").
    let pulls: any PullService
    let isSignedIn: @MainActor () -> Bool
    let runPhoneWork: @MainActor () -> Void
    let scanSource: ScanSource
    /// Where an order's label comes from to print it, and the printer.
    let labelFiles: any LabelFileSource
    let printer: any LabelPrinter
    /// Whether the seller saw "How Pack check works", which the to-ship list shows once.
    let defaults: UserDefaults
    /// On or off; the Sales tab shows "Pack orders" while it is on.
    public let settings: PackCheckSettingsModel
    /// Saving an item's sticker as a file, from a list (docs/features/pack-check.md, "Saving a
    /// sticker as a file").
    public let stickerSaving: StickerSaveModel
    /// The label size every sticker is made in, one for the account.
    public let stickerSize: StickerSizeModel
    /// An item's own screen (Inventory's), by the item's id: what Pull items opens for the item a
    /// scan named or a row of its lists. Until the app sets it, they open nothing.
    public var itemScreen: (@MainActor (_ itemID: String) -> AnyView)?

    /// `phoneWork` reads the labels Listora asks this phone for, and `sessions` are the
    /// marketplace sessions it downloads a label to print through; `scannedCodes` stands in for
    /// the camera in UI tests (`LISTORA_SCANNED_CODES`), and `scriptedPrinting` for the
    /// marketplace's label and the print sheet (`LISTORA_SCRIPTED_PRINTING`).
    public convenience init(
        apiClient: APIClient,
        accessTokens: AccessTokenStore,
        phoneWork: (any PhoneWorkTrigger)? = nil,
        sessions: any MarketplaceSessionStore,
        allowsLocalHTTP: Bool = false,
        scannedCodes: [String]? = nil,
        scriptedPrinting: Bool = false,
        defaults: UserDefaults = .standard,
    ) {
        let run: @MainActor () -> Void = { [weak phoneWork] in phoneWork?.runPhoneWork(.userAction) }
        self.init(
            service: APIPackCheckService(client: apiClient.client),
            bins: APIBinsService(client: apiClient.client),
            pulls: APIPullService(client: apiClient.client),
            isSignedIn: { accessTokens.grant != nil },
            runPhoneWork: run,
            scanSource: scannedCodes.map { .scripted(ScriptedScans($0)) } ?? .camera,
            labelFiles: scriptedPrinting
                ? ScriptedLabelFiles()
                : SessionLabelFiles(sessions: sessions, allowsLocalHTTP: allowsLocalHTTP),
            printer: scriptedPrinting ? ScriptedPrinter() : AirPrinter(),
            defaults: defaults,
            stickerSizes: APIStickerSizeService(client: apiClient.client),
            folderPicker: scriptedPrinting ? .scripted(StickerSaveModel.scriptedFolder) : .system,
        )
    }

    init(
        service: any PackCheckService,
        bins: any BinsService = UnavailableBins(),
        pulls: any PullService = UnavailablePulls(),
        isSignedIn: @escaping @MainActor () -> Bool = { true },
        runPhoneWork: @escaping @MainActor () -> Void = {},
        scanSource: ScanSource = .camera,
        labelFiles: any LabelFileSource = ScriptedLabelFiles(),
        printer: any LabelPrinter = ScriptedPrinter(),
        defaults: UserDefaults = .standard,
        stickerSizes: any StickerSizeService = UnavailableStickerSizes(),
        folderPicker: StickerSaveModel.FolderPicker = .system,
    ) {
        self.service = service
        self.bins = bins
        self.pulls = pulls
        self.isSignedIn = isSignedIn
        self.runPhoneWork = runPhoneWork
        self.scanSource = scanSource
        self.labelFiles = labelFiles
        self.printer = printer
        self.defaults = defaults
        settings = PackCheckSettingsModel(service: service, defaults: defaults, onEnabled: runPhoneWork)
        let size = StickerSizeModel(service: stickerSizes, defaults: defaults)
        stickerSize = size
        stickerSaving = StickerSaveModel(
            folder: BookmarkedStickerFolder(defaults: defaults),
            size: size,
            printer: printer,
            picker: folderPicker,
        )
    }

    /// Settings > Pack check: the switch, and what it does.
    public func settingsScreen() -> some View {
        PackCheckSettingsView(environment: self)
    }

    /// The to-ship list, where packing starts (the Sales tab's "Pack orders").
    public func ordersScreen() -> some View {
        PackOrdersScreen(environment: self)
    }

    /// One sale's order as Pack check sees it, for the sale's screen; `nil` when it has none.
    public func saleOrder(saleID: String) async throws(APIFailure) -> Components.Schemas.PackOrder? {
        try await service.saleOrder(saleID: saleID)
    }

    /// Packing one order from its sale's screen: the same flow as the to-ship list's, for that
    /// order alone (its label and stickers print from it). A packed order opens on its package.
    public func salePackScreen(
        _ order: Components.Schemas.PackOrder,
        onClose: @escaping @MainActor () -> Void,
    ) -> some View {
        SalePackScreen(environment: self, order: order, onClose: onClose)
    }

    /// Printing an item's sticker (the item screen, and after listing).
    public func stickerScreen(_ request: StickerRequest) -> some View {
        StickerPrintView(stickers: [request], size: stickerSize)
    }

    /// Settings > Stickers: the label size, and the folder saved stickers go to.
    public func stickerSettingsScreen() -> some View {
        StickerSettingsView(model: stickerSaving)
    }

    /// What saving a sticker asks and shows, for the app's root: the first save's question, the
    /// folder picker, the save menu when the folder cannot be opened, and the sheet that saves
    /// many stickers at once.
    public func stickerSaveHost() -> some ViewModifier {
        StickerSaveHost(model: stickerSaving, presentsBulk: true)
    }

    /// "Saved to Listora Stickers/JR/8.pdf", for the app to lay over its screens, above the tab
    /// rail.
    public func stickerSavedNote() -> some View {
        StickerSavedNote(model: stickerSaving)
    }

    /// Settings > Storage bins: every bin, making one, and each bin's items and sticker.
    public func binsScreen() -> some View {
        BinsView(environment: self)
    }

    /// Putting items in a bin (the item screen, a saved item, a run's kept items): scan the
    /// bin's sticker or pick one. `onDone` gets the bin they are in once Listora has it, or nil
    /// when the item was taken out of its bin.
    public func binPicker(
        _ request: BinRequest,
        onDone: @escaping @MainActor (BinChoice?) -> Void,
    ) -> some View {
        BinPickerView(environment: self, request: request, onDone: onDone)
    }

    /// Pull items: the camera on the shelf, each sticker answered at once, and the To pull list
    /// by bin (from Pack orders).
    public func pullScreen() -> some View {
        PullItemsScreen(environment: self)
    }

    /// One item's place in the pulling stage, for the item's own screen to keep while it shows
    /// (`sku` is the item's system code): it has nothing to show unless the item sold and waits
    /// to ship, then offers "Ready to pack", and once pulled "Put it back".
    public func itemPull(sku: String) -> ItemPullModel {
        ItemPullModel(sku: sku, service: pulls)
    }

    func makePullModel() -> PullItemsModel {
        PullItemsModel(service: pulls, isSignedIn: isSignedIn)
    }

    func makeOrdersModel() -> PackOrdersModel {
        PackOrdersModel(service: service, isSignedIn: isSignedIn, runPhoneWork: runPhoneWork)
    }

    /// Printing an order's label with its stickers.
    func makeLabelPrint(_ order: PackOrder, onChange: @escaping @MainActor (PackOrder) -> Void) -> LabelPrintModel {
        LabelPrintModel(order: order, service: service, files: labelFiles, printer: printer, onChange: onChange)
    }

    /// Refreshes the setting the Sales tab shows the way in by.
    public func refreshSetting() async {
        guard isSignedIn() else { return }
        await settings.load()
    }

    public static func resetLocalData(defaults: UserDefaults) {
        PackCheckSettingsModel.resetLocalData(defaults: defaults)
        PackCheckExplainer.resetLocalData(defaults: defaults)
        defaults.removeObject(forKey: StickerLookupModel.explainedKey)
        StickerSaveModel.resetLocalData(defaults: defaults)
        StickerSizeModel.resetLocalData(defaults: defaults)
    }
}

/// Holds one order's packing session for as long as its cover shows.
private struct SalePackScreen: View {
    let environment: PackCheckEnvironment
    let onClose: @MainActor () -> Void
    @State private var session: PackSessionModel

    init(environment: PackCheckEnvironment, order: PackOrder, onClose: @escaping @MainActor () -> Void) {
        self.environment = environment
        self.onClose = onClose
        _session = State(initialValue: PackSessionModel(orders: [order], service: environment.service))
    }

    var body: some View {
        PackSessionView(model: session, environment: environment, onClose: onClose)
    }
}

/// Holds the list's model for as long as the screen shows.
private struct PackOrdersScreen: View {
    let environment: PackCheckEnvironment
    @State private var model: PackOrdersModel

    init(environment: PackCheckEnvironment) {
        self.environment = environment
        _model = State(initialValue: environment.makeOrdersModel())
    }

    var body: some View {
        PackOrdersView(environment: environment, model: model)
    }
}

/// Holds Pull items' model for as long as the screen shows.
private struct PullItemsScreen: View {
    let environment: PackCheckEnvironment
    @State private var model: PullItemsModel

    init(environment: PackCheckEnvironment) {
        self.environment = environment
        _model = State(initialValue: environment.makePullModel())
    }

    var body: some View {
        PullItemsView(environment: environment, model: model)
    }
}

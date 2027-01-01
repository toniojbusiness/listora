import APIClient
import Core
import Foundation
import InventoryFeature
import PackCheckFeature
import PhoneExecutionFeature
import ReviewFeature
import SalesFeature
import SwiftUI
import TasksFeature
import TodayFeature

/// Scan a sticker (docs/features/pack-check.md): one scanner for the whole app, opened by the
/// button at the top of Today and Inventory, and by the link on a sticker the iPad's own Camera
/// read (`listora://item/<SKU>`).
@MainActor
@Observable
public final class StickerScanning {
    public struct Opening: Identifiable, Equatable {
        public let id = UUID()
        /// The sticker already read (the Camera's link); nil starts at the camera.
        public let scan: StickerScan?
    }

    /// The scanner on screen; nil while it is closed.
    public var opening: Opening?

    public func open(_ scan: StickerScan? = nil) {
        opening = Opening(scan: scan)
    }

    /// The button at the top of Today and Inventory, and the tasks Today's marketplace issues open over it.
    func attach(to inventory: InventoryEnvironment, _ today: TodayEnvironment, _ tasks: TasksEnvironment) {
        today.taskDestination = { itemID, taskID, onFinished in
            tasks.taskScreen(itemID: itemID, taskID: taskID, onFinished: onFinished)
        }
        let button: @MainActor () -> AnyView = { [self] in AnyView(ScanStickerButton { [self] in open() }) }
        inventory.scanButton = button
        today.scanButton = button
    }
}

extension AppDependencies {
    /// The scanner: Pack check's camera, and Inventory's item for the sticker it reads.
    func stickerScanScreen(_ opening: StickerScanning.Opening) -> some View {
        packCheck.stickerLookup(
            opening: opening.scan,
            findItem: { [inventory] sku async throws(APIFailure) in try await inventory.itemID(forSKU: sku) },
            itemScreen: { [inventory] itemID in AnyView(inventory.itemDetail(itemID: itemID)) },
        )
    }
}

/// The Sales tab, and Pack check's place in the app (docs/features/pack-check.md): Sales > Pack
/// orders, a sale's "Pack this order", the item screen's sticker, and storage bins.
extension AppDependencies {
    static func makePackCheck(
        _ apiClient: APIClient,
        _ accessTokens: AccessTokenStore,
        _ phone: PhoneExecutionEnvironment,
        _ build: (configuration: AppConfiguration, launchOptions: DebugLaunchOptions),
        _ defaults: UserDefaults,
    ) -> PackCheckEnvironment {
        let (configuration, launchOptions) = build
        return PackCheckEnvironment(
            apiClient: apiClient,
            accessTokens: accessTokens,
            phoneWork: phone.runner,
            sessions: phone.sessions,
            allowsLocalHTTP: configuration.environment.allowsInsecureHTTP,
            scannedCodes: launchOptions.scannedCodes,
            scriptedPrinting: launchOptions.scriptedPrinting,
            defaults: defaults,
        )
    }

    /// Sales: the feed, each sale, and its delists, which run at once on this phone and show the
    /// phone's progress.
    static func makeSales(
        _ apiClient: APIClient,
        _ accessTokens: AccessTokenStore,
        _ showSignIn: @escaping @MainActor () -> Void,
        _ phone: PhoneExecutionEnvironment,
        _ packCheck: PackCheckEnvironment,
    ) -> SalesEnvironment {
        let sales = SalesEnvironment(
            apiClient: apiClient, accessTokens: accessTokens, onSignIn: showSignIn, phoneWork: phone.runner,
            packOrders: packCheck.ordersEntry, salePacking: packCheck.salePackEntry,
        )
        sales.phoneProgress = phone.runner
        return sales
    }
}

@MainActor
extension PackCheckEnvironment {
    /// The Sales tab's way into the to-ship list, shown while Pack check is on.
    var ordersEntry: PackOrdersEntry {
        PackOrdersEntry(
            isShown: { [settings] in settings.isEnabled },
            screen: { [self] in AnyView(ordersScreen()) },
            refresh: { [self] in await refreshSetting() },
        )
    }

    /// A sale's screen: "Pack this order" while Pack check is on, and its package once packed.
    var salePackEntry: SalePackEntry {
        SalePackEntry(
            isOn: { [settings] in settings.isEnabled },
            order: { [self] saleID async throws(APIFailure) in try await saleOrder(saleID: saleID) },
            packScreen: { [self] order, onClose in AnyView(salePackScreen(order, onClose: onClose)) },
        )
    }

    /// The item screen's "Print sticker" (near the top while Pack check is on), its offer after
    /// listing while Pack check is on, and its "Ready to pack" for an item that sold and waits to
    /// ship; the lists' "Save sticker"; and the item's screen for Pull items, which opens the item
    /// a scan named.
    func attach(to inventory: InventoryEnvironment) {
        inventory.stickerScreen = { [self] request in AnyView(stickerScreen(request)) }
        inventory.stickerSaving = StickerSaving(
            save: { [stickerSaving] source in await stickerSaving.save(source) },
            saveAll: { [stickerSaving] sources in stickerSaving.saveAll(sources) },
        )
        inventory.isPackCheckOn = { [settings] in settings.isEnabled }
        inventory.binPicker = { [self] request, onDone in AnyView(binPicker(request, onDone: onDone)) }
        inventory.pulling = { [self] sku in
            let pull = itemPull(sku: sku)
            return ItemPulling(isShown: { pull.isShown }, load: { await pull.load() }, row: { AnyView(pull.row()) })
        }
        itemScreen = { [weak inventory] itemID in AnyView(inventory?.itemDetail(itemID: itemID)) }
    }

    /// Storage bins (docs/features/storage-bins.md) for a saved item and a batch's or run's saved
    /// items.
    func attach(to review: ReviewEnvironment) {
        review.binPicker = BinPicking { [self] request, onDone in AnyView(binPicker(request, onDone: onDone)) }
    }
}

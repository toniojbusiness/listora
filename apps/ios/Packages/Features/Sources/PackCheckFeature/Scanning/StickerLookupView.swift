import APIClient
import Core
import DesignSystem
import SwiftUI

/// What an item's sticker is for, in the two sentences the Print sticker screen and Scan a
/// sticker both say.
enum StickerPurpose {
    static let title = "What an item's sticker is for"
    static let sentences = "The sticker goes on the item's bag. Scanning it opens the item in Listora, "
        + "and when you pack, scanning it with the shipping label makes sure the right item goes in "
        + "the right package."
}

/// The way into Scan a sticker, for Today's and Inventory's top bar.
public struct ScanStickerButton: View {
    private let action: @MainActor () -> Void

    public init(action: @escaping @MainActor () -> Void) {
        self.action = action
    }

    public var body: some View {
        // Its name in words, beside the picture: a top bar shows a Label as its picture alone.
        Button(action: action) {
            HStack(spacing: Spacing.xs) {
                Image(systemName: "qrcode.viewfinder")
                    .accessibilityHidden(true)
                Text("Scan a sticker")
            }
        }
        .accessibilityIdentifier("stickerScan.open")
    }
}

extension PackCheckEnvironment {
    /// Scan a sticker (docs/features/pack-check.md): the camera reads an item's sticker and opens
    /// the item, with its listings, or a bin's and opens the bin; anything else it says is not a
    /// Listora sticker, with what it read. `scan` is a sticker already read (the link on a newly
    /// printed one, which the Camera opened Listora with). `findItem` finds the item a system
    /// code names and `itemScreen` is its screen, which are Inventory's.
    public func stickerLookup(
        opening scan: StickerScan? = nil,
        findItem: @escaping @MainActor (_ sku: String) async throws(APIFailure) -> String?,
        itemScreen: @escaping @MainActor (_ itemID: String) -> AnyView,
    ) -> some View {
        StickerLookupView(
            environment: self,
            model: StickerLookupModel(bins: bins, findItem: findItem, isSignedIn: isSignedIn, defaults: defaults),
            opening: scan,
            itemScreen: itemScreen,
        )
    }
}

/// The scanner, and on its navigation stack the item or the bin a sticker names; Back is the
/// scanner again, for the next sticker.
struct StickerLookupView: View {
    let environment: PackCheckEnvironment
    let opening: StickerScan?
    let itemScreen: @MainActor (String) -> AnyView
    @State private var model: StickerLookupModel
    @State private var openedFirst = false
    @Environment(\.dismiss) private var dismiss

    init(
        environment: PackCheckEnvironment,
        model: StickerLookupModel,
        opening: StickerScan?,
        itemScreen: @escaping @MainActor (String) -> AnyView,
    ) {
        self.environment = environment
        self.opening = opening
        self.itemScreen = itemScreen
        _model = State(initialValue: model)
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            content
                .padding(Spacing.md)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Palette.background)
                .navigationTitle("Scan a sticker")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") { dismiss() }
                            .accessibilityIdentifier("stickerScan.close")
                    }
                }
                .navigationDestination(for: StickerLookupModel.Found.self) { found in
                    opened(found)
                        // Done closes the scanner from the item or the bin; Back is the camera.
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Done") { dismiss() }
                                    .accessibilityIdentifier("stickerScan.done")
                            }
                        }
                }
                // Back from the item or the bin: the camera again, for the next sticker.
                .onChange(of: model.path) { _, path in
                    if path.isEmpty {
                        model.scanAgain()
                    }
                }
                // Once: the task runs again each time Back shows the scanner.
                .task {
                    if let opening, !openedFirst {
                        openedFirst = true
                        await model.open(opening)
                    }
                }
        }
    }

    @ViewBuilder
    private func opened(_ found: StickerLookupModel.Found) -> some View {
        switch found {
        case let .item(id): itemScreen(id)
        case let .bin(id): BinDetailView(environment: environment, binID: id) {}
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .scanning:
            VStack(spacing: Spacing.md) {
                if model.explainsSticker {
                    Banner(
                        StickerPurpose.title,
                        message: StickerPurpose.sentences,
                        tone: .neutral,
                        systemImage: "qrcode",
                        action: .init("Got it", identifier: "stickerScan.gotIt") { Motion.perform { model.gotIt() } },
                        identifier: "stickerScan.purpose",
                    )
                }
                ScannerPane(
                    source: environment.scanSource,
                    withoutCamera: "You can type the code printed on the sticker into the search at the top "
                        + "of Inventory.",
                ) { code in
                    Task { await model.scanned(code) }
                }
                .id(model.round)
                Text("Point the camera at the QR code on an item's sticker or a bin's sticker.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .multilineTextAlignment(.center)
            }
        case .looking:
            ProgressView("Looking it up")
                .font(Typography.body)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityIdentifier("stickerScan.looking")
        case let .problem(problem):
            EmptyStateView(
                systemImage: problem.isFailure ? "exclamationmark.triangle" : "qrcode.viewfinder",
                tone: problem.isFailure ? .failed : nil,
                title: problem.title,
                message: problem.message,
                action: .init("Scan another sticker", systemImage: "qrcode.viewfinder") { model.scanAgain() },
            )
            .accessibilityIdentifier("stickerScan.problem")
        }
    }
}

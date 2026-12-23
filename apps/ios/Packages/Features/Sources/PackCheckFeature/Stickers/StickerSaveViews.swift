import Core
import DesignSystem
import SwiftUI
import UniformTypeIdentifiers

/// What saving a sticker shows (``StickerSaveModel``): the question before the first save, the
/// system's folder picker, and the system's save menu when the folder cannot be opened. One at
/// the app's root, and one on each sheet that saves or picks from above it (Settings > Stickers):
/// the one that appeared last shows them, since a screen under a sheet cannot.
struct StickerSaveHost: ViewModifier {
    @Bindable var model: StickerSaveModel
    /// The app's root also shows the sheet that saves many stickers; a host on a sheet does not.
    var presentsBulk = false
    @State private var id = UUID()

    private var isActive: Bool {
        model.hosts.last == id
    }

    func body(content: Content) -> some View {
        content
            .onAppear { model.hosts.append(id) }
            .onDisappear { model.hosts.removeAll { $0 == id } }
            .sheet(item: presentsBulk ? $model.bulk : .constant(nil)) { bulk in
                StickerBulkSaveSheet(model: bulk, saving: model) { model.bulk = nil }
            }
            .alert(
                title(of: model.alert),
                isPresented: Binding(get: { isActive && model.alert != nil }, set: {
                    if !$0 {
                        model.alert = nil
                    }
                }),
                presenting: model.alert,
                actions: actions(for:),
                message: { Text(message(of: $0)) },
            )
            .modifier(StickerPickers(model: model, isActive: isActive))
    }

    private func title(of alert: StickerSaveModel.Alert?) -> String {
        switch alert {
        case .chooseFolder, nil: "Where should Listora save stickers?"
        case .folderLost(_, reason: nil): "Listora can't open your sticker folder"
        case .folderLost: "Listora couldn't save there"
        case .folderRefused: "Listora can't use that folder"
        case let .savedBeside(saved): "Saved as \(saved.fileName)"
        case .notSaved: "Sticker not saved"
        }
    }

    private func message(of alert: StickerSaveModel.Alert) -> String {
        switch alert {
        case .chooseFolder:
            "Choose a folder once. Listora makes a folder named \(StickerFilePlace.rootFolder) in it, with a folder "
                + "for each client, and saves every sticker there without asking again."
        case let .folderLost(export, reason):
            [
                reason ?? "The folder may have been moved or deleted.",
                export.map { "Save \($0.fileName) yourself this time, or choose the folder again." }
                    ?? "Choose the folder again.",
            ].joined(separator: " ")
        case .folderRefused:
            "Choose another one, such as a folder in On My \(ThisDevice.name) or in iCloud Drive."
        case let .savedBeside(saved):
            "\(StickerFilePlace.rootFolder)/\(saved.place.folder) already has a file named \(saved.place.fileName()) "
                + "that is not this item's sticker. Listora left it as it is and saved this sticker beside it."
        case let .notSaved(message):
            message
        }
    }

    @ViewBuilder
    private func actions(for alert: StickerSaveModel.Alert) -> some View {
        switch alert {
        case .chooseFolder, .folderRefused:
            Button("Choose a folder") { model.pickFolder() }
            Button("Cancel", role: .cancel) { model.cancelWaiting() }
        case let .folderLost(export, _):
            if let export {
                Button("Save \(export.fileName) yourself") { model.saveByHand(export) }
            }
            Button("Choose the folder again") { model.pickFolder() }
            Button("Cancel", role: .cancel) { model.cancelWaiting() }
        case let .savedBeside(saved):
            Button("Show") { model.show(saved) }
            Button("OK", role: .cancel) {}
        case .notSaved:
            Button("OK", role: .cancel) {}
        }
    }
}

/// The system's folder picker, and its save menu for a sticker saved by hand.
private struct StickerPickers: ViewModifier {
    @Bindable var model: StickerSaveModel
    let isActive: Bool

    func body(content: Content) -> some View {
        content
            .fileImporter(
                isPresented: Binding(
                    get: { isActive && model.isPickingFolder },
                    set: {
                        if !$0 {
                            model.isPickingFolder = false
                        }
                    },
                ),
                allowedContentTypes: [.folder],
                allowsMultipleSelection: false,
                onCompletion: { result in
                    let folder = result.flatMap { folders in
                        folders.first.map(Result.success) ?? .failure(CocoaError(.userCancelled))
                    }
                    Task { await model.folderPicked(folder) }
                },
                onCancellation: { model.cancelWaiting() },
            )
            .fileExporter(
                isPresented: Binding(get: { isActive && model.export != nil }, set: {
                    if !$0 {
                        model.export = nil
                    }
                }),
                document: model.export.map { StickerDocument(pdf: $0.pdf) },
                contentType: .pdf,
                defaultFilename: model.export?.fileName,
                onCompletion: { [export = model.export] result in
                    if let export {
                        model.exportFinished(result, of: export)
                    }
                },
            )
    }
}

/// A sticker's PDF as the system's save menu takes it.
private struct StickerDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.pdf]
    let pdf: Data

    init(pdf: Data) {
        self.pdf = pdf
    }

    init(configuration: ReadConfiguration) throws {
        pdf = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration _: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: pdf)
    }
}

/// "Saved to Listora Stickers/JR/8.pdf", with Show: over the screens and above the tab rail,
/// whichever tab or client page the sticker was saved from.
struct StickerSavedNote: View {
    @Bindable var model: StickerSaveModel

    var body: some View {
        Color.clear
            .allowsHitTesting(false)
            .toast($model.toast)
    }
}

/// The label sizes to choose from, on the Print sticker screen and in Settings > Stickers.
struct StickerFormatPicker: View {
    @Binding var formatID: String

    private var format: StickerFormat {
        StickerFormat(rawValue: formatID) ?? .roll225x125
    }

    var body: some View {
        ForEach(StickerFormat.allCases) { option in
            Button { formatID = option.rawValue } label: {
                HStack {
                    VStack(alignment: .leading, spacing: Spacing.xxs) {
                        Text(option.name).font(Typography.body)
                        Text(option.detail)
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                    }
                    Spacer()
                    if option == format {
                        Image(systemName: "checkmark").foregroundStyle(Palette.brand.color)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(option == format ? .isSelected : [])
            .accessibilityIdentifier("sticker.format.\(option.rawValue)")
        }
    }
}

/// Settings > Stickers: the label size every sticker is made in, and the folder saved stickers go
/// to, with the way to change it.
struct StickerSettingsView: View {
    @Bindable var model: StickerSaveModel
    @AppStorage(StickerFormat.storageKey) private var formatID = StickerFormat.roll225x125.rawValue

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    SectionHeader("Label size", subtitle: "Every sticker is printed and saved in this size.")
                    StickerFormatPicker(formatID: $formatID)
                }
                .cardStyle(.flat)
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    SectionHeader(
                        "Saved stickers",
                        subtitle: "Save sticker, on an item in Inventory or on a client's page, saves its sticker "
                            + "as a PDF named by the number of its code, in a folder for each client.",
                    )
                    Text("JR008 is saved as \(StickerFilePlace(clientCode: "JR008", sku: "").path()).")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let folderName = model.folderName {
                        Label {
                            Text("\(StickerFilePlace.rootFolder), in \(folderName)")
                                .font(Typography.body)
                                .foregroundStyle(Palette.textPrimary)
                                .fixedSize(horizontal: false, vertical: true)
                        } icon: {
                            Image(systemName: "folder").foregroundStyle(Palette.brand.color)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("stickers.folder")
                        // Side by side where both fit; one under the other in a narrow window or
                        // at a large text size.
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: Spacing.sm) { folderButtons }
                            VStack(alignment: .leading, spacing: Spacing.sm) { folderButtons }
                        }
                    } else {
                        Text("No folder chosen yet. Listora asks for one the first time you save a sticker, "
                            + "or choose it now.")
                            .font(Typography.body)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("stickers.noFolder")
                        Button("Choose a folder", systemImage: "folder.badge.plus") { model.pickFolder() }
                            .buttonStyle(.listora(.secondary, size: .compact))
                            .accessibilityIdentifier("stickers.chooseFolder")
                    }
                }
                .cardStyle(.flat)
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Stickers")
        .navigationBarTitleDisplayMode(.inline)
        // Settings is a sheet over the app: its own host shows the picker from here.
        .modifier(StickerSaveHost(model: model))
        .toast($model.toast)
    }

    @ViewBuilder
    private var folderButtons: some View {
        Button("Show in Files", systemImage: "arrow.up.forward.app") { model.showFolder() }
            .buttonStyle(.listora(.secondary, size: .compact))
            .fixedSize()
            .accessibilityIdentifier("stickers.showFolder")
        Button("Change the folder", systemImage: "folder.badge.gearshape") { model.pickFolder() }
            .buttonStyle(.listora(.secondary, size: .compact))
            .fixedSize()
            .accessibilityIdentifier("stickers.changeFolder")
    }
}

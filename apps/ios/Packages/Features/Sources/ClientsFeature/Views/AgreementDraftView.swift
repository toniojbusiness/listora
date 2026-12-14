import DesignSystem
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

/// Adding a client's signed agreement, or replacing the one kept: pages scanned with the camera,
/// chosen from Photos, or chosen from Files (photos or a PDF), up to six, then Save. The pages
/// are held in memory until Save sends them; nothing is written to this device.
///
/// It says once, before any picture is taken, to cover or leave out bank and ID numbers:
/// Listora keeps none of those anywhere.
struct AgreementDraftView: View {
    @Bindable var model: AgreementDraftModel
    /// In debug UI tests: "Choose photos" adds this folder's first JPEGs.
    let fixturePhotos: URL?
    @State private var showsScanner = false
    @State private var showsFiles = false
    @State private var picked: [PhotosPickerItem] = []
    @Environment(\.dismiss) private var dismiss

    /// How many fixture photos a UI test's "Choose photos" adds.
    private static let fixturePages = 2

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    Banner(
                        "Cover any bank or ID numbers first",
                        message: AgreementRules.numbersNotice,
                        tone: .actionNeeded,
                        systemImage: "hand.raised.fill",
                        identifier: "agreement.draft.notice",
                    )
                    if let failure = model.failure {
                        Banner("Couldn't save", message: failure, tone: .failed, identifier: "agreement.draft.failure")
                    }
                    pages
                    sources
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .navigationTitle(model.replaces ? "Replace signed agreement" : "Add signed agreement")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        // Pages already sent by a Save that failed are taken off the server again.
                        Task { await model.discard() }
                        dismiss()
                    }
                    .disabled(model.isSaving)
                    .accessibilityIdentifier("agreement.draft.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            if await model.save() {
                                dismiss()
                            }
                        }
                    }
                    .disabled(!model.canSave)
                    .accessibilityIdentifier("agreement.draft.save")
                }
            }
            // Pages picked are lost with the sheet, so it closes only by Cancel or Save.
            .interactiveDismissDisabled(model.isSaving || !model.pages.isEmpty)
            .fullScreenCover(isPresented: $showsScanner) {
                DocumentScanner { scanned in
                    model.add(scanned)
                }
                .ignoresSafeArea()
            }
            .fileImporter(
                isPresented: $showsFiles,
                allowedContentTypes: [.pdf, .image],
                allowsMultipleSelection: true,
            ) { result in
                addFiles(result)
            }
            .onChange(of: picked) { _, items in
                guard !items.isEmpty else { return }
                picked = []
                Task { await addPhotos(items) }
            }
        }
    }

    // MARK: The pages

    private var pages: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Pages",
                subtitle: model.replaces
                    ? "Save replaces the agreement kept now with these pages."
                    : "Up to \(AgreementRules.maxPages): photos of the paper, or a PDF file.",
            )
            if model.pages.isEmpty {
                Text("No pages yet.")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .frame(maxWidth: .infinity, minHeight: Layout.minimumTapTarget, alignment: .leading)
                    .cardStyle(.flat)
                    .accessibilityIdentifier("agreement.draft.empty")
            } else {
                FlowLayout {
                    ForEach(Array(model.pages.enumerated()), id: \.element.id) { index, page in
                        AgreementDraftPageTile(page: page, number: index + 1, isLocked: model.isSaving) {
                            model.remove(page.id)
                        }
                    }
                }
            }
            HStack(spacing: Spacing.xs) {
                Text(model.savingText ?? model.countText)
                    .font(Typography.metadata)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityIdentifier("agreement.draft.count")
                if model.isSaving {
                    BrandSpinner()
                        .controlSize(.small)
                }
            }
            if let problem = model.problem {
                Banner(
                    "Not added",
                    message: problem,
                    tone: .failed,
                    identifier: "agreement.draft.problem",
                )
            }
        }
    }

    // MARK: Where a page comes from

    private var sources: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if VNDocumentCameraViewController.isSupported {
                Button("Scan with the camera", systemImage: "doc.viewfinder") {
                    showsScanner = true
                }
                .buttonStyle(.listoraPrimary)
                .accessibilityIdentifier("agreement.draft.scan")
            }
            photosButton
                .buttonStyle(.listoraSecondary)
                .accessibilityIdentifier("agreement.draft.photos")
            Button("Choose a file", systemImage: "folder") {
                showsFiles = true
            }
            .buttonStyle(.listoraSecondary)
            .accessibilityIdentifier("agreement.draft.files")
        }
        .disabled(model.isSaving || model.freeSlots == 0)
    }

    @ViewBuilder
    private var photosButton: some View {
        if let fixturePhotos {
            Button("Choose photos", systemImage: "photo.on.rectangle") {
                model.add(Self.fixtures(in: fixturePhotos))
            }
        } else {
            PhotosPicker(
                selection: $picked,
                maxSelectionCount: max(model.freeSlots, 1),
                selectionBehavior: .ordered,
                matching: .images,
                preferredItemEncoding: .compatible,
            ) {
                Label("Choose photos", systemImage: "photo.on.rectangle")
            }
        }
    }

    private func addPhotos(_ items: [PhotosPickerItem]) async {
        var loaded: [Data] = []
        var missed = false
        for item in items {
            if let data = try? await item.loadTransferable(type: Data.self) {
                loaded.append(data)
            } else {
                missed = true
            }
        }
        model.add(loaded)
        if missed {
            model.couldNotRead()
        }
    }

    private func addFiles(_ result: Result<[URL], any Error>) {
        guard case let .success(urls) = result else {
            model.couldNotRead()
            return
        }
        var loaded: [Data] = []
        var missed = false
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer {
                if scoped {
                    url.stopAccessingSecurityScopedResource()
                }
            }
            if let data = try? Data(contentsOf: url) {
                loaded.append(data)
            } else {
                missed = true
            }
        }
        model.add(loaded)
        if missed {
            model.couldNotRead()
        }
    }

    private static func fixtures(in directory: URL) -> [Data] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return files
            .filter { $0.pathExtension.lowercased() == "jpg" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .prefix(fixturePages)
            .compactMap { try? Data(contentsOf: $0) }
    }
}

/// One page of a draft: its picture small, its number, and a button to take it out.
struct AgreementDraftPageTile: View {
    let page: AgreementDraftModel.Page
    let number: Int
    let isLocked: Bool
    let onRemove: @MainActor () -> Void
    @State private var picture: Image?

    init(
        page: AgreementDraftModel.Page,
        number: Int,
        isLocked: Bool,
        picture: Image? = nil,
        onRemove: @escaping @MainActor () -> Void,
    ) {
        self.page = page
        self.number = number
        self.isLocked = isLocked
        _picture = State(initialValue: picture)
        self.onRemove = onRemove
    }

    private static let size = CGSize(width: 104, height: 136)

    var body: some View {
        ZStack(alignment: .topTrailing) {
            ZStack(alignment: .bottomLeading) {
                paper
                Text(page.kind == .pdf ? "PDF \(number)" : "\(number)")
                    .font(Typography.label)
                    .foregroundStyle(Palette.onMedia)
                    .padding(.horizontal, Spacing.xs)
                    .padding(.vertical, Spacing.xxs)
                    .background(Palette.scrim.color.opacity(0.6), in: Capsule())
                    .padding(Spacing.xs)
            }
            .frame(width: Self.size.width, height: Self.size.height)
            .clipShape(RoundedRectangle(cornerRadius: Radius.medium, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: Radius.medium, style: .continuous)
                    .strokeBorder(Palette.separator, lineWidth: 1)
            }
            .accessibilityElement()
            .accessibilityLabel(page.kind == .pdf ? "Page \(number), a PDF file" : "Page \(number), a photo")
            .accessibilityIdentifier("agreement.draft.page.\(number)")
            Button("Remove page \(number)", systemImage: "xmark.circle.fill", action: onRemove)
                .labelStyle(.iconOnly)
                .font(Typography.title3)
                .symbolRenderingMode(.palette)
                .foregroundStyle(Palette.onMedia, Palette.scrim.color.opacity(0.7))
                .frame(width: Layout.minimumTapTarget, height: Layout.minimumTapTarget)
                .contentShape(Rectangle())
                .disabled(isLocked)
                .accessibilityIdentifier("agreement.draft.remove.\(number)")
        }
        .task(id: page.id) {
            picture = AgreementRendering
                .image(of: page.prepared, maxPixels: AgreementRendering.thumbnailPixels)
                .map { Image(decorative: $0, scale: 1) }
        }
    }

    @ViewBuilder
    private var paper: some View {
        if let picture {
            picture
                .resizable()
                .scaledToFill()
                .frame(width: Self.size.width, height: Self.size.height)
        } else {
            Rectangle()
                .fill(Palette.surfaceSecondary)
                .overlay {
                    Image(systemName: page.kind == .pdf ? "doc.richtext" : "photo")
                        .font(Typography.title3)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityHidden(true)
                }
        }
    }
}

/// The system's document camera: it finds the paper's edges, straightens each page, and hands
/// the pages over as JPEG data. It does not read what a page says.
private struct DocumentScanner: UIViewControllerRepresentable {
    let onScanned: @MainActor ([Data]) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let scanner = VNDocumentCameraViewController()
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_: VNDocumentCameraViewController, context _: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onScanned: onScanned, dismiss: { dismiss() })
    }

    /// VisionKit calls its delegate on the main thread without saying so in its types.
    @MainActor
    final class Coordinator: NSObject, @preconcurrency VNDocumentCameraViewControllerDelegate {
        let onScanned: @MainActor ([Data]) -> Void
        let dismiss: @MainActor () -> Void

        init(onScanned: @escaping @MainActor ([Data]) -> Void, dismiss: @escaping @MainActor () -> Void) {
            self.onScanned = onScanned
            self.dismiss = dismiss
        }

        func documentCameraViewController(
            _: VNDocumentCameraViewController,
            didFinishWith scan: VNDocumentCameraScan,
        ) {
            // One more than fits, so the seller is told when pages were left out.
            let count = min(scan.pageCount, AgreementRules.maxPages + 1)
            let pages = (0 ..< count).compactMap { scan.imageOfPage(at: $0).jpegData(compressionQuality: 0.9) }
            onScanned(pages)
            dismiss()
        }

        func documentCameraViewControllerDidCancel(_: VNDocumentCameraViewController) {
            dismiss()
        }

        func documentCameraViewController(_: VNDocumentCameraViewController, didFailWithError _: any Error) {
            dismiss()
        }
    }
}

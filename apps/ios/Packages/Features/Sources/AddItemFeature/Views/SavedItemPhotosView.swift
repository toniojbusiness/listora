import DesignSystem
import PhotosUI
import SwiftUI

/// "Add photos" for an item that is already saved, opened from its Edit: the camera or the
/// library, as on the Add screen, then each photo added to the item after the ones it has. The
/// sheet shows each photo's progress and closes by Done, which tells the caller how many were
/// added.
struct SavedItemPhotosView: View {
    @State private var model: SavedItemPhotosModel
    private let environment: AddItemEnvironment
    private let onFinished: @MainActor (Int) -> Void
    @State private var unloaded: PickedPhotos<PhotosPickerItem>?
    @State private var isCapturing = false

    init(model: SavedItemPhotosModel, environment: AddItemEnvironment, onFinished: @escaping @MainActor (Int) -> Void) {
        _model = State(initialValue: model)
        self.environment = environment
        self.onFinished = onFinished
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    Text(
                        "New photos go after the ones the item has. A listing that is already on a shop keeps "
                            + "the photos it has there.",
                    )
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("savedPhotos.note")
                    sources
                    UnloadedPhotosNotice(picked: $unloaded) { await model.add(library: $0) }
                    if model.unreadable > 0 {
                        Banner(
                            model
                                .unreadable == 1 ? "1 photo couldn't be read" :
                                "\(model.unreadable) photos couldn't be read",
                            message: "It was not added. Choose it again, or take it with the camera.",
                            tone: .failed,
                            identifier: "savedPhotos.unreadable",
                        )
                    }
                    progress
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .navigationTitle("Add photos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { onFinished(model.addedCount) }
                        .disabled(model.isAdding)
                        .accessibilityIdentifier("savedPhotos.done")
                }
            }
        }
        // It closes by Done, so the item's Edit hears how many photos were added.
        .interactiveDismissDisabled()
        .fullScreenCover(isPresented: $isCapturing) {
            CameraCaptureView(camera: environment.makeCamera(), capacity: model.roomLeft) { shots in
                isCapturing = false
                await model.add(shots)
            }
        }
    }

    /// The camera and the library, while the item has room; else why there is none.
    @ViewBuilder
    private var sources: some View {
        if model.roomLeft > 0 {
            AdaptiveStack {
                if environment.isCameraAvailable {
                    Button {
                        isCapturing = true
                    } label: {
                        Label("Camera", systemImage: "camera.fill")
                    }
                    .buttonStyle(.listoraSecondary)
                    .disabled(model.isAdding)
                    .accessibilityIdentifier("savedPhotos.camera")
                }
                PhotoLibraryButton(
                    maxCount: model.roomLeft,
                    fixturePhotosDirectory: environment.fixturePhotosDirectory,
                    unloaded: $unloaded,
                    onPicked: { await model.add(library: $0) },
                    title: "Choose from library",
                    systemImage: "photo.badge.plus",
                )
                .buttonStyle(.listoraSecondary)
                .disabled(model.isAdding)
                .accessibilityIdentifier("savedPhotos.library")
            }
        } else {
            Text("An item can have \(DraftStore.maxPhotosPerDraft) photos, and this one has them. Remove one first.")
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("savedPhotos.full")
        }
    }

    /// Each photo chosen, with where it stands.
    @ViewBuilder
    private var progress: some View {
        if !model.entries.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                ForEach(Array(model.entries.enumerated()), id: \.element.id) { index, entry in
                    if index > 0 {
                        Divider()
                    }
                    row(entry, at: index)
                }
                if model.hasFailures, !model.isAdding {
                    Button("Try again", systemImage: "arrow.clockwise") { Task { await model.retry() } }
                        .buttonStyle(.listoraSecondary)
                        .accessibilityIdentifier("savedPhotos.retry")
                }
            }
            .cardStyle()
        }
    }

    private func row(_ entry: SavedItemPhotosModel.Entry, at index: Int) -> some View {
        HStack(spacing: Spacing.sm) {
            Group {
                if let image = UIImage(data: entry.photo.data) {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    Palette.surfaceSecondary.color
                }
            }
            .frame(width: 56, height: 56)
            .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
            .accessibilityHidden(true)
            Text(words(for: entry.state))
                .font(Typography.subheadline)
                .foregroundStyle(entry.state == .added ? Palette.textPrimary : Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.sm)
            if entry.state == .adding {
                ProgressView()
            } else if entry.state == .added {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(Palette.success)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("savedPhotos.photo.\(index)")
    }

    private func words(for state: SavedItemPhotosModel.State) -> String {
        switch state {
        case .waiting: "Waiting"
        case .adding: "Adding"
        case .added: "Added"
        case let .failed(reason): "Not added. \(reason)"
        }
    }
}

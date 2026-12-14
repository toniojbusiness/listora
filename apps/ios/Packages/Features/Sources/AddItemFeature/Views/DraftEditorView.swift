import Core
import DesignSystem
import PhotosUI
import SwiftUI

/// One draft's photos: their order (the first is the cover), roles, and upload status. Tap a
/// photo to change its role, crop it, make it the cover, or remove it; drag photos to reorder.
/// Review item and adding photos sit at the bottom, within thumb reach. "Review item" opens the
/// review once the server has every photo; tapped earlier, it waits for the upload and then opens
/// it.
struct DraftEditorView: View {
    let draftID: String
    let model: AddItemModel
    let environment: AddItemEnvironment
    let onReview: (ItemReviewRequest) -> Void

    @State private var draft: Draft?
    @State private var selection: PhotoSelection?
    /// The photo the detail sheet last showed, kept on screen for the moment a cleanup's new photo
    /// takes to reach the observed draft.
    @State private var shownPhoto: DraftPhotoRecord?
    @State private var isCapturing = false
    @State private var isConfirmingDelete = false
    @State private var unloadedPhotos: PickedPhotos<PhotosPickerItem>?
    /// "Review item" was tapped before the upload finished.
    @State private var isWaitingToReview = false
    /// The seller is choosing who the item is for.
    @State private var isChoosingOwner = false
    @Namespace private var photoTransition
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var columns: [GridItem] {
        let count = dynamicTypeSize.isAccessibilitySize ? 2 : 3
        return Array(repeating: GridItem(.flexible(), spacing: Spacing.xs), count: count)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                if let draft {
                    let summary = summary(draft)
                    Banner(
                        summary.text,
                        tone: summary.tone.statusTone,
                        systemImage: summary.tone.systemImage,
                        action: bannerAction(summary, of: draft),
                        identifier: "draft.uploadSummary",
                    )
                    .motion(value: summary)
                    .sensoryFeedback(trigger: summary.tone) { _, tone in
                        switch tone {
                        case .success: .success
                        case .danger: .error
                        case .neutral, .empty, .warning: nil
                        }
                    }
                    ownerCard(draft)
                    photoGrid(draft)
                    Label(
                        "Tap a photo to set what it shows, crop, or remove it. Drag to reorder; the first is "
                            + "the cover.",
                        systemImage: "hand.tap",
                    )
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                }
            }
            .padding(Spacing.md)
        }
        .background(Palette.background)
        .navigationTitle(draft?.name ?? "New draft")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button("Delete draft", systemImage: "trash", role: .destructive) { isConfirmingDelete = true }
                } label: {
                    Label("More", systemImage: "ellipsis")
                }
                .accessibilityIdentifier("draft.more")
            }
        }
        .bottomActionBar {
            if let draft {
                if !draft.photos.isEmpty, environment.reviewDestination != nil {
                    reviewButton
                }
                addPhotoButtons(draft)
            }
        }
        .onAppear { model.meter.enter(draftID) }
        .onDisappear {
            isWaitingToReview = false
            model.meter.setWaiting(false, for: draftID)
            model.meter.leave(draftID)
        }
        .onChange(of: reviewRequest) { _, request in
            guard isWaitingToReview, let request else { return }
            openReview(request)
        }
        .onChange(of: canWaitForUpload) { _, canWait in
            if !canWait, isWaitingToReview {
                isWaitingToReview = false
                model.meter.setWaiting(false, for: draftID)
            }
        }
        .confirmationDialog("Delete this draft?", isPresented: $isConfirmingDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { model.deleteDraft(draftID) }
        } message: {
            Text("Its photos are removed from this \(ThisDevice.name) and from Listora.")
        }
        .sheet(
            item: $selection,
            onDismiss: { shownPhoto = nil },
            content: { selection in
                // Zooms back into the tile of the photo now open: after a cleanup, the new one's.
                photoDetail(for: selection)
                    .navigationTransition(.zoom(sourceID: selection.photoID, in: photoTransition))
            },
        )
        .fullScreenCover(isPresented: $isCapturing) {
            CameraCaptureView(
                camera: environment.makeCamera(),
                capacity: DraftStore.maxPhotosPerDraft - (draft?.photos.count ?? 0),
            ) { shots in
                isCapturing = false
                _ = await model.save(shots, to: draftID)
            }
        }
        .task(id: draftID) {
            do {
                for try await draft in model.store.observeDraft(id: draftID) {
                    self.draft = draft
                    if draft == nil {
                        dismiss()
                    }
                }
            } catch {
                dismiss()
            }
        }
    }

    @ViewBuilder
    private func addPhotoButtons(_ draft: Draft) -> some View {
        let remaining = DraftStore.maxPhotosPerDraft - draft.photos.count
        UnloadedPhotosNotice(picked: $unloadedPhotos, onPicked: addPhotos)
        AdaptiveStack { addButtons(remaining: remaining) }
        if remaining <= 0 {
            Text("This draft has the most photos an item can have (\(DraftStore.maxPhotosPerDraft)).")
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
        }
    }

    @ViewBuilder
    private func addButtons(remaining: Int) -> some View {
        if environment.isCameraAvailable {
            Button {
                isCapturing = true
            } label: {
                Label("Camera", systemImage: "camera.fill")
            }
            .buttonStyle(.listoraSecondary)
            .disabled(remaining <= 0)
            .accessibilityIdentifier("draft.camera")
        }
        PhotoLibraryButton(
            maxCount: remaining,
            fixturePhotosDirectory: environment.fixturePhotosDirectory,
            unloaded: $unloadedPhotos,
            onPicked: addPhotos,
            title: "Add photos",
            systemImage: "photo.badge.plus",
        )
        .buttonStyle(.listoraSecondary)
        .disabled(remaining <= 0 || model.isPreparingPhotos)
        .loading(model.isPreparingPhotos)
        .accessibilityIdentifier("draft.addPhotos")
    }

    private func addPhotos(_ images: [Data]) async {
        _ = await model.addPhotos(images, to: draftID)
    }

    private func summary(_ draft: Draft) -> DraftUploadSummary {
        DraftUploadSummary(
            draft: draft,
            transferring: model.activity.transferring,
            isSignedIn: model.activity.isSignedIn,
            isOffline: model.activity.isOffline,
        )
    }

    /// The review of the draft's item, once the server has all of its photos.
    private var reviewRequest: ItemReviewRequest? {
        guard let draft, summary(draft).isComplete, let itemID = draft.record.serverItemID else { return nil }
        return ItemReviewRequest(sessionID: draftID, itemID: itemID, sku: draft.record.sku)
    }

    /// The upload is still going (signed in, nothing stopped, the server in reach), so the
    /// review can wait for it.
    private var canWaitForUpload: Bool {
        guard let draft else { return false }
        let summary = summary(draft)
        return model.activity.isSignedIn && !model.activity.isOffline && !summary.canRetry && summary.tone != .empty
    }

    private func openReview(_ request: ItemReviewRequest) {
        isWaitingToReview = false
        model.meter.setWaiting(false, for: draftID)
        onReview(request)
    }

    @ViewBuilder
    private var reviewButton: some View {
        Button {
            if let reviewRequest {
                openReview(reviewRequest)
            } else {
                isWaitingToReview = true
                model.meter.setWaiting(true, for: draftID)
            }
        } label: {
            if isWaitingToReview {
                HStack(spacing: Spacing.xs) {
                    BrandSpinner(color: Palette.onBrand)
                    Text("Uploading, then review")
                }
            } else {
                Label("Review item", systemImage: "sparkles")
            }
        }
        .buttonStyle(.listoraPrimary)
        .disabled(isWaitingToReview || (reviewRequest == nil && !canWaitForUpload))
        .accessibilityIdentifier("draft.review")
        if reviewRequest == nil, !canWaitForUpload, !model.activity.isSignedIn {
            Text("Sign in to upload the photos, then review the item.")
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
        } else if reviewRequest == nil, !isWaitingToReview, model.activity.isOffline {
            // The item is safe here; reviewing it is what waits for the connection.
            Text(NeedsInternet.message(for: "Reviewing the item"))
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .accessibilityIdentifier("draft.reviewNeedsInternet")
        }
    }
}

/// "Listing for" on a draft (docs/features/batch.md): whose the item is, its code or "Code on the
/// way", and choosing again while that can still be said on this iPhone.
extension DraftEditorView {
    /// Retry when the upload stopped; Choose when Listora refused the item for its owner, which
    /// asking again would not change. A batch's item is chosen for with its whole bag, on the
    /// batch's screen.
    private func bannerAction(_ summary: DraftUploadSummary, of draft: Draft) -> Banner.Action? {
        if summary.needsOwner {
            guard model.listingFor != nil, draft.record.batchID == nil else { return nil }
            return Banner.Action("Choose", identifier: "draft.chooseOwner") { isChoosingOwner = true }
        }
        return summary.canRetry ? Banner.Action("Retry", identifier: "draft.retry") { model.retry(draftID) } : nil
    }

    /// Whose the item is. A draft of a batch changes with its whole bag, on the batch's screen;
    /// one already in Listora is moved on its client's page.
    @ViewBuilder
    private func ownerCard(_ draft: Draft) -> some View {
        if let owner = draft.record.owner, OwnerTags.shows(owner, showsOwn: model.showsOwnTag) {
            OwnerCard(
                owner: owner,
                code: draft.record.clientCode,
                // No code is on its way to a draft Listora refused for its owner.
                showsCode: !draft.record.ownerRefused,
                onChange: changeOwner(of: draft),
            )
            // On the card, not the screen, which already presents the photo's sheet.
            .sheet(isPresented: $isChoosingOwner) {
                if let listingFor = model.listingFor {
                    ListingForPicker(model: listingFor, current: owner) {
                        model.setOwner($0, ofDraft: draftID)
                    }
                }
            }
        }
    }

    /// Opens the choice, while the draft's owner can still change here.
    private func changeOwner(of draft: Draft) -> (@MainActor () -> Void)? {
        guard draft.record.canChangeOwner, draft.record.batchID == nil, draft.record.scanID == nil,
              model.listingFor != nil else { return nil }
        return { isChoosingOwner = true }
    }
}

extension DraftEditorView {
    private func photoGrid(_ draft: Draft) -> some View {
        LazyVGrid(columns: columns, spacing: Spacing.xs) {
            ForEach(Array(draft.photos.enumerated()), id: \.element.id) { index, photo in
                Button {
                    selection = PhotoSelection(id: photo.id, photoID: photo.id)
                } label: {
                    PhotoTile(
                        photo: photo,
                        index: index,
                        url: model.store.fileURL(for: photo),
                        status: PhotoUploadStatus(
                            photo: photo,
                            isTransferring: model.activity.transferring.contains(photo.id),
                            isSignedIn: model.activity.isSignedIn,
                            isOffline: model.activity.isOffline,
                        ),
                    )
                }
                .buttonStyle(.plain)
                .matchedTransitionSource(id: photo.id, in: photoTransition)
                .accessibilityIdentifier("photo.tile.\(index)")
                .draggable(photo.id)
                .dropDestination(for: String.self) { items, _ in
                    guard let moved = items.first, moved != photo.id else { return false }
                    Motion.perform(Motion.gentle) {
                        model.movePhoto(moved, to: index)
                    }
                    return true
                }
            }
        }
        .motion(Motion.gentle, value: draft.photos.map(\.id))
    }
}

extension DraftEditorView {
    /// The open photo's detail. A photo that is gone (removed, or cropped into a new one) closes
    /// the sheet; one that a background cleanup is replacing stays on screen meanwhile.
    @ViewBuilder
    private func photoDetail(for selection: PhotoSelection) -> some View {
        let current = draft?.photos.first(where: { $0.id == selection.photoID })
            ?? (try? model.store.photo(id: selection.photoID))
        if let photo = current ?? shownPhoto {
            PhotoDetailView(photo: photo, model: model) { newID in
                self.selection?.photoID = newID
            }
            .task(id: current) {
                guard current == nil else {
                    shownPhoto = current
                    return
                }
                // A replacement lands within a moment; a photo still missing after it is gone.
                try? await Task.sleep(for: .milliseconds(800))
                guard !Task.isCancelled else { return }
                self.selection = nil
            }
        } else {
            Color.clear.onAppear { self.selection = nil }
        }
    }
}

/// The photo open in the detail sheet. `id` stays the photo first opened, so the sheet stays up
/// when a background cleanup replaces the photo; `photoID` follows the replacement.
struct PhotoSelection: Identifiable {
    let id: String
    var photoID: String
}

extension DraftUploadSummary.Tone {
    var systemImage: String {
        switch self {
        case .neutral: "arrow.up.circle.fill"
        case .empty: "photo.badge.plus"
        case .success: "checkmark.circle.fill"
        case .warning: "person.crop.circle.badge.exclamationmark"
        case .danger: "exclamationmark.triangle.fill"
        }
    }
}

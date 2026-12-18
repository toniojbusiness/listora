import DesignSystem
import SwiftUI

/// The photos of a saved item, in Edit: each one opens its choices (make it the cover, move it
/// earlier or later, remove it). A change is made at once and the section says so; removing
/// asks first, with the typed word.
struct ItemPhotosSection: View {
    @Bindable var model: ItemPhotosModel
    @Environment(\.photoAdding) private var photoAdding
    @State private var isAdding = false

    private let columns = [GridItem(.adaptive(minimum: 96, maximum: 132), spacing: Spacing.sm)]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader(
                "Photos",
                subtitle: subtitle,
            )
            if let failure = model.failure {
                Banner("Not changed", message: failure, tone: .failed, identifier: "itemEdit.photos.failure")
            }
            LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.sm) {
                ForEach(Array(model.photos.enumerated()), id: \.element.id) { index, photo in
                    tile(photo, at: index)
                }
            }
            addButton
        }
        .removalConfirmation($model.asking) { _ in
            Task { await model.remove() }
        }
        .sheet(isPresented: $isAdding) {
            if let photoAdding {
                photoAdding.screen(model.itemID, model.room) { added in
                    isAdding = false
                    if added > 0 {
                        Task { await model.photosWereAdded() }
                    }
                }
            }
        }
    }

    private var subtitle: String {
        switch model.photos.count {
        case 0: "This item has no photo yet."
        case 1:
            photoAdding == nil
                ? "The item's only photo, so it stays."
                : "The item's only photo, so it stays. Add another to take its place."
        default: "The first is the cover. Tap a photo to move or remove it; that is saved at once."
        }
    }

    /// "Add photos", where the app has the Add screen's camera and library to add them with.
    @ViewBuilder
    private var addButton: some View {
        if photoAdding != nil {
            Button("Add photos", systemImage: "photo.badge.plus") { isAdding = true }
                .buttonStyle(.listora(.secondary, size: .compact))
                .disabled(model.isWorking)
                .accessibilityIdentifier("itemEdit.photos.add")
        }
    }

    /// A photo with its choices; the only photo has none, and is just shown.
    @ViewBuilder
    private func tile(_ photo: Photo, at index: Int) -> some View {
        if model.photos.count > 1 {
            choices(for: photo, at: index)
        } else {
            thumbnail(of: photo, isCover: true)
                .accessibilityLabel("Photo 1 of 1, the cover")
                .accessibilityIdentifier("itemEdit.photo.0")
        }
    }

    private func choices(for photo: Photo, at index: Int) -> some View {
        Menu {
            if index > 0 {
                Button("Make cover", systemImage: "star") { Task { await model.makeCover(photo.id) } }
                Button("Move earlier", systemImage: "arrow.left") { Task { await model.move(photo.id, by: -1) } }
            }
            if model.canMove(photo.id, by: 1) {
                Button("Move later", systemImage: "arrow.right") { Task { await model.move(photo.id, by: 1) } }
            }
            if model.canRemove {
                Button("Remove photo", systemImage: "trash", role: .destructive) { model.askToRemove(photo.id) }
            }
        } label: {
            thumbnail(of: photo, isCover: index == 0)
        }
        .disabled(model.isWorking)
        .accessibilityLabel(
            index == 0
                ? "Photo 1 of \(model.photos.count), the cover"
                : "Photo \(index + 1) of \(model.photos.count)",
        )
        .accessibilityIdentifier("itemEdit.photo.\(index)")
    }

    private func thumbnail(of photo: Photo, isCover: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.small, style: .continuous)
        return Palette.surfaceSecondary.color
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                RemoteImage(url: photo.urls.flatMap { URL(string: $0.thumbnail) }) {
                    Image(systemName: "photo")
                        .font(Typography.title3)
                        .foregroundStyle(Palette.textSecondary)
                }
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(Palette.separator, lineWidth: 1))
            .overlay(alignment: .topLeading) {
                if isCover {
                    Text("Cover")
                        .font(Typography.caption)
                        .foregroundStyle(Palette.textPrimary)
                        .padding(.horizontal, Spacing.xs)
                        .padding(.vertical, Spacing.xxs)
                        .background(Palette.surface, in: Capsule())
                        .padding(Spacing.xs)
                }
            }
            .opacity(model.isWorking ? 0.6 : 1)
    }
}

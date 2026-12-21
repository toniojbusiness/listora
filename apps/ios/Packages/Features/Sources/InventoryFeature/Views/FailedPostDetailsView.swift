import DesignSystem
import ListoraAPI
import SwiftUI

/// The details of a listing that did not go through (docs/features/failed-posts.md): the
/// listing as its shop would get it, in the order of the shop's own form, with the field the
/// shop refused first and why. Each field that is hers opens the screen that already changes it
/// (Edit item, or the listing's own review); nothing is corrected by itself. "Try again" sends
/// the listing again through its own retry; "Not now" closes the details and leaves the listing
/// as it was, with its Retry.
struct FailedPostDetailsView: View {
    let environment: InventoryEnvironment
    @Bindable var model: FailedPostDetailsModel
    /// Closes the details: Not now, or once the listing is sent again.
    let onClose: @MainActor () -> Void
    /// Runs once the listing is sent again, before the details close: it is no longer one to check.
    var onSent: (@MainActor () -> Void)?

    @State private var editingItem = false
    @State private var correcting: ListingFlowModel?
    /// The listing's own review is being opened (its item is read first).
    @State private var openingListing = false

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle(model.post.map { "\($0.shopName) listing" } ?? "Listing")
            .navigationBarTitleDisplayMode(.inline)
            .task {
                if model.post == nil {
                    await model.load()
                }
            }
            .sheet(isPresented: $editingItem) {
                if let post = model.post, let screen = environment.editScreen {
                    screen(post.item.id) { saved in
                        editingItem = false
                        if saved {
                            Task { await model.load() }
                        }
                    }
                }
            }
            .sheet(
                item: $correcting,
                onDismiss: { Task { await model.load() } },
                content: { flow in ListingFlowView(model: flow) { correcting = nil } },
            )
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 4, label: "Loading the listing") {
                SkeletonRow().cardStyle(.flat)
            }
            .padding(Spacing.md)
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Listing unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .gone:
            EmptyStateView(
                systemImage: "checkmark.circle",
                title: "Nothing to check here now",
                message: "This listing was tried again since. Its item shows how it is going.",
                action: .init("Close", handler: onClose),
            )
        case .loaded:
            if let post = model.post {
                details(of: post)
            }
        }
    }

    private func details(of post: FailedPost) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                FailedPostItemHeader(post: post)
                Banner(post.title, message: post.message, tone: .failed, identifier: "failedPost.message")
                if let problem = model.problem {
                    Banner(
                        "\(post.shopName) won't take it like this yet",
                        message: problem,
                        tone: .failed,
                        identifier: "failedPost.problem",
                    )
                    .transition(.rise)
                }
                if let note = post.note {
                    Banner("It can't be changed here yet", message: note, tone: .neutral, identifier: "failedPost.note")
                }
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    SectionHeader(
                        "What \(post.shopName) gets",
                        subtitle: "Check each one. Change what is wrong, then try again.",
                    )
                    ForEach(Array(model.fields.enumerated()), id: \.offset) { index, field in
                        FailedPostFieldCard(
                            field: field,
                            shopName: post.shopName,
                            index: index,
                            isOpening: openingListing,
                            onChange: model.editor(of: field).flatMap { editor in
                                canOpen(editor) ? { open(editor, post: post) } : nil
                            },
                        )
                    }
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
            .motion(value: model.problem)
        }
        .bottomActionBar { actions }
        .interactiveDismissDisabled(model.isTrying)
    }

    /// Try again (the listing's own retry) and Not now, which closes the details and nothing else.
    @ViewBuilder
    private var actions: some View {
        if model.tryAgain != nil {
            Button("Try again", systemImage: "arrow.clockwise") {
                Task {
                    if await model.tryAgainNow() {
                        // Sent, not yet confirmed: a light tap, not a success.
                        Haptics.play(.tap)
                        onSent?()
                        onClose()
                    }
                }
            }
            .buttonStyle(.listoraPrimary)
            .loading(model.isTrying)
            .disabled(model.isTrying)
            .accessibilityIdentifier("failedPost.tryAgain")
        }
        Button("Not now", action: onClose)
            .buttonStyle(.listoraSecondary)
            .disabled(model.isTrying)
            .accessibilityIdentifier("failedPost.notNow")
    }

    /// Whether this app has the screen that changes such a field.
    private func canOpen(_ editor: FailedPostDetailsModel.Editor) -> Bool {
        switch editor {
        case .item: environment.editScreen != nil
        case .listing: true
        }
    }

    private func open(_ editor: FailedPostDetailsModel.Editor, post: FailedPost) {
        switch editor {
        case .item:
            editingItem = true
        case .listing:
            guard !openingListing else { return }
            openingListing = true
            Task {
                defer { openingListing = false }
                // The listing's review works on the item as it is now.
                guard let item = try? await environment.service.item(id: post.item.id) else { return }
                correcting = environment.makeListingCorrection(item: item, marketplace: post.marketplace.id)
            }
        }
    }
}

/// The item a failed listing is of: its cover, its code, and its title.
struct FailedPostItemHeader: View {
    let post: FailedPost

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.sm) {
            let shape = RoundedRectangle(cornerRadius: Radius.small, style: .continuous)
            Palette.surfaceSecondary.color
                .frame(width: 56, height: 56)
                .overlay {
                    RemoteImage(url: post.item.thumbnailUrl.flatMap { URL(string: $0) }) {
                        Image(systemName: "photo")
                            .foregroundStyle(Palette.textSecondary)
                    }
                }
                .clipShape(shape)
                .overlay(shape.strokeBorder(Palette.separator, lineWidth: 1))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(post.item.sku)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                if let title = post.item.title {
                    Text(title)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

/// One field of the shop's form: its name, what the shop gets, what the failed try's record
/// says of it, and the way to change it when it is hers.
struct FailedPostFieldCard: View {
    let field: FailedPostField
    let shopName: String
    let index: Int
    let isOpening: Bool
    /// Opens the screen that changes the field; nil when it cannot be changed here.
    let onChange: (() -> Void)?

    private var isRefused: Bool {
        field.state.value1 == .refused
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                Text(field.label)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                Spacer(minLength: Spacing.xs)
                stateMark
            }
            if let photos = field.photos, !photos.isEmpty {
                photoStrip(photos)
            } else {
                Text(field.value ?? "Nothing filled in")
                    .font(Typography.body)
                    .foregroundStyle(field.value == nil ? Palette.textSecondary : Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            if isRefused, let reason = field.reason {
                Text(reason)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.danger)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("failedPost.field.\(index).reason")
            }
            if let onChange {
                if let also = field.alsoChanges {
                    Text(also)
                        .font(Typography.caption)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button(changeTitle, systemImage: "pencil", action: onChange)
                    .buttonStyle(.listoraTertiary)
                    .disabled(isOpening)
                    .accessibilityIdentifier("failedPost.field.\(index).change")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle(isRefused ? .tinted(.failed) : .flat)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("failedPost.field.\(index)")
    }

    /// "Change the brand", by the form's own name for the field.
    private var changeTitle: String {
        "Change \(field.label.lowercased())"
    }

    /// What the failed try's record says, in a word; nothing where nothing is recorded.
    @ViewBuilder
    private var stateMark: some View {
        switch field.state.value1 {
        case .refused:
            StatusBadge("\(shopName) refused it", tone: .failed)
        case .kept:
            StatusBadge("Fine", tone: .success)
        case .changed:
            StatusBadge("Changed, not sent yet", tone: .neutral)
        case .unknown, nil:
            EmptyView()
        }
    }

    /// The photos the shop gets, in posting order, the cover first.
    private func photoStrip(_ photos: [Components.Schemas.FailedPostPhoto]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.xs) {
                ForEach(Array(photos.enumerated()), id: \.offset) { position, photo in
                    let shape = RoundedRectangle(cornerRadius: Radius.small, style: .continuous)
                    Palette.surfaceSecondary.color
                        .frame(width: 72, height: 72)
                        .overlay {
                            RemoteImage(url: URL(string: photo.url)) {
                                Image(systemName: "photo")
                                    .foregroundStyle(Palette.textSecondary)
                            }
                        }
                        .clipShape(shape)
                        .overlay(shape.strokeBorder(Palette.separator, lineWidth: 1))
                        .accessibilityLabel(position == 0 ? "Cover photo" : "Photo \(position + 1)")
                }
            }
        }
        .accessibilityLabel(field.value ?? "Photos")
    }
}

extension View {
    /// The details of a listing that did not go through, as a sheet over a screen that has the
    /// listing (the item's): open while `model` is set; `onDismiss` runs once it closes.
    func failedPostDetailsSheet(
        _ model: Binding<FailedPostDetailsModel?>,
        environment: InventoryEnvironment,
        onDismiss: @escaping @MainActor () -> Void,
    ) -> some View {
        sheet(item: model, onDismiss: onDismiss) { details in
            NavigationStack {
                FailedPostDetailsView(environment: environment, model: details) { model.wrappedValue = nil }
            }
            .presentationSizing(.page)
        }
    }
}

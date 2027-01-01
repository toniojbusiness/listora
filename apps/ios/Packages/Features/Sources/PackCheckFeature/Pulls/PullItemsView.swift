import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// Pull items: the camera stays open on the shelf, each sticker scanned is answered at once in
/// big plain words and a color (green for an item to take, a red stop for one to leave), and the
/// To pull list under it, by bin in walking order, counts down. Under that, the Pulled list
/// names every item that is off the shelf for an order not packed yet. The last pull, and any
/// item on the Pulled list, can be put back with one tap. The item a scan named, and each row,
/// opens the item's own screen. Every sentence and count is the server's.
struct PullItemsView: View {
    let environment: PackCheckEnvironment
    @Bindable var model: PullItemsModel
    @State private var typed = ""
    /// The item whose own screen is open over this one.
    @State private var opened: OpenedItem?

    /// An item's own screen, opened from the answer or a row.
    struct OpenedItem: Identifiable, Hashable {
        let id: String
    }

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle("Pull items")
            .navigationBarTitleDisplayMode(.inline)
            .task { await model.load() }
            .refreshable { await model.load() }
            .navigationDestination(item: $opened) { item in
                environment.itemScreen?(item.id)
            }
            // Back from an item, where it may have been pulled or put back.
            .onChange(of: opened) { _, opened in
                if opened == nil {
                    Task { await model.load() }
                }
            }
    }

    /// Opens an item's own screen; nil where the app gave Pull items none.
    private var open: (@MainActor (String) -> Void)? {
        guard environment.itemScreen != nil else { return nil }
        return { itemID in opened = OpenedItem(id: itemID) }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 3, label: "Loading the items to pull")
        case .signedOut:
            EmptyStateView(
                systemImage: "person.crop.circle.badge.questionmark",
                title: "Sign in to pull your sold items",
                message: "What sold and is still on the shelf shows up here once you sign in.",
            )
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Items to pull unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .loaded:
            if model.isOff {
                off
            } else {
                shelf
            }
        }
    }

    /// Pack check is off: the server's words say so and how to turn it on, and the switch is one
    /// tap away.
    private var off: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                Banner(
                    "Pack check is off",
                    message: model.list?.summary,
                    tone: .actionNeeded,
                    identifier: "pull.off",
                )
                NavigationLink {
                    environment.settingsScreen()
                } label: {
                    Label("Open Pack check", systemImage: "shippingbox")
                }
                .buttonStyle(ListoraButtonStyle(.primary))
                .accessibilityIdentifier("pull.openSettings")
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
    }

    private var shelf: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                if opened == nil {
                    PullCamera(source: environment.scanSource) { code in
                        Task { await model.scanned(code) }
                    }
                } else {
                    // An item's screen is open over this one: the camera is off until she is
                    // back, so a sticker in its view pulls nothing meanwhile.
                    Color.clear.frame(height: PullCamera.height)
                }
                typeCode
                if model.isChecking {
                    HStack(spacing: Spacing.sm) {
                        ProgressView()
                        Text("Checking the sticker...")
                            .font(Typography.body)
                    }
                    .frame(maxWidth: .infinity)
                    .cardStyle(.flat)
                }
                if let error = model.error {
                    Banner(
                        "That did not go through",
                        message: error,
                        tone: .failed,
                        action: model.failedCode == nil
                            ? nil
                            : .init("Try again", identifier: "pull.retry") { Task { await model.retry() } },
                        identifier: "pull.error",
                    )
                }
                if let answer = model.answer {
                    PullAnswerPanel(
                        scan: answer,
                        isPuttingBack: model.isPuttingBack && model.puttingBackItemID == nil,
                        open: open,
                    ) {
                        Task { await model.putBack() }
                    }
                }
                if let list = model.list {
                    PullListSection(list: list, open: open)
                    if !list.pulledItems.isEmpty {
                        PulledListSection(
                            list: list,
                            puttingBack: model.puttingBackItemID,
                            isBusy: model.isPuttingBack,
                            open: open,
                        ) { entry in
                            Task { await model.putBack(entry) }
                        }
                    }
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
    }

    /// The code as she reads it on the sticker, for a sticker the camera won't read.
    private var typeCode: some View {
        HStack(spacing: Spacing.xs) {
            TextField("Or type the code on the sticker", text: $typed)
                .textFieldStyle(.roundedBorder)
                .font(Typography.code)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .onSubmit(submitTyped)
                .accessibilityIdentifier("pull.typed")
            Button("Use") { submitTyped() }
                .buttonStyle(ListoraButtonStyle(.secondary, size: .compact))
                .disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty || model.isChecking)
                .accessibilityIdentifier("pull.useTyped")
        }
    }

    private func submitTyped() {
        let code = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else { return }
        typed = ""
        Task { await model.scanned(code) }
    }
}

/// What the scan means, big and in color, with the item it named, which opens the item's own
/// screen, and "Put it back" under a pull.
struct PullAnswerPanel: View {
    let scan: PullScan
    let isPuttingBack: Bool
    /// Opens the item's own screen; nil shows the item without a way in.
    var open: (@MainActor (String) -> Void)?
    let onPutBack: @MainActor () -> Void

    var body: some View {
        let tone = StatusTone(scan.tone)
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(alignment: .top, spacing: Spacing.sm) {
                Image(systemName: icon)
                    .font(.system(size: 36, weight: .bold))
                    .foregroundStyle(tone.color.color)
                    .accessibilityHidden(true)
                Text(scan.headline)
                    .font(Typography.title)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("pull.headline")
            }
            if let detail = scan.detail {
                Text(detail)
                    .font(Typography.body)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("pull.detail")
            }
            if let item = scan.item {
                OpensItem(itemID: item.itemId, open: open) {
                    HStack(spacing: Spacing.sm) {
                        ItemPhoto(url: item.thumbnailUrl, side: 72)
                        VStack(alignment: .leading, spacing: Spacing.xxs) {
                            if let code = item.clientCode {
                                Text(code)
                                    .font(Typography.sku)
                                    .foregroundStyle(Palette.textSecondary)
                            }
                            Text(item.title ?? item.description)
                                .font(Typography.headline)
                                .foregroundStyle(Palette.textPrimary)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                            if let bin = item.location?.code {
                                Label("Bin \(bin)", systemImage: "archivebox")
                                    .font(Typography.smallEmphasis)
                                    .foregroundStyle(Palette.textPrimary)
                            }
                        }
                    }
                }
                .accessibilityIdentifier("pull.item")
            }
            if scan.canPutBack {
                Button(action: onPutBack) {
                    Label(isPuttingBack ? "Putting it back..." : "Put it back", systemImage: "arrow.uturn.backward")
                }
                .buttonStyle(ListoraButtonStyle(.secondary))
                .disabled(isPuttingBack)
                .accessibilityIdentifier("pull.putBack")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.md)
        .background(tone.softColor.color)
        .clipShape(RoundedRectangle(cornerRadius: Radius.large))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pull.answer.\(scan.verdict.value1?.rawValue ?? "unknown")")
    }

    private var icon: String {
        switch StatusTone(scan.tone) {
        case .success: "checkmark.seal.fill"
        case .failed: "xmark.octagon.fill"
        case .actionNeeded: "exclamationmark.triangle.fill"
        default: "info.circle.fill"
        }
    }
}

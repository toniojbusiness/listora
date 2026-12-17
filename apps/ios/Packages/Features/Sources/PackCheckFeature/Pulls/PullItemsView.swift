import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// Pull items: the camera stays open on the shelf, each sticker scanned is answered at once in
/// big plain words and a color (green for an item to take, a red stop for one to leave), and the
/// To pull list under it, by bin in walking order, counts down. The last pull can be put back
/// with one tap. Every sentence and count is the server's.
struct PullItemsView: View {
    let environment: PackCheckEnvironment
    @Bindable var model: PullItemsModel
    @State private var typed = ""

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle("Pull items")
            .navigationBarTitleDisplayMode(.inline)
            .task { await model.load() }
            .refreshable { await model.load() }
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
                PullCamera(source: environment.scanSource) { code in
                    Task { await model.scanned(code) }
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
                    PullAnswerPanel(scan: answer, isPuttingBack: model.isPuttingBack) {
                        Task { await model.putBack() }
                    }
                }
                if let list = model.list {
                    PullListSection(list: list)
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

/// What the scan means, big and in color, with the item it named and "Put it back" under a pull.
struct PullAnswerPanel: View {
    let scan: PullScan
    let isPuttingBack: Bool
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
                        if let bin = item.location?.code {
                            Label("Bin \(bin)", systemImage: "archivebox")
                                .font(Typography.smallEmphasis)
                                .foregroundStyle(Palette.textPrimary)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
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

/// The To pull list: the server's one line, then each bin's items in the server's order.
struct PullListSection: View {
    let list: PullList

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("To pull", subtitle: list.summary)
                .accessibilityIdentifier("pull.summary")
            ForEach(list.bins, id: \.title) { bin in
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                        Label(bin.title, systemImage: bin.code == nil ? "tray" : "archivebox")
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                        if let label = bin.label {
                            Text(label)
                                .font(Typography.subheadline)
                                .foregroundStyle(Palette.textSecondary)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("pull.bin.\(bin.code ?? "none")")
                    ForEach(bin.items, id: \.item.itemId) { entry in
                        PullRow(entry: entry)
                    }
                }
                .cardStyle(.ruled)
            }
        }
    }
}

/// One sold item still on the shelf: its photo, its code, its name, and the day it sold.
private struct PullRow: View {
    let entry: PullEntry

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            ItemPhoto(url: entry.item.thumbnailUrl, side: 56)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                if let code = entry.item.clientCode {
                    Text(code)
                        .font(Typography.sku)
                        .foregroundStyle(Palette.textSecondary)
                }
                Text(entry.item.title ?? entry.item.description)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .lineLimit(2)
                Text(soldLine)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("pull.row.\(entry.item.sku)")
    }

    /// "Sold on Depop on Dec 15", and for an order of several items how far it is pulled, with
    /// the server's two numbers.
    private var soldLine: String {
        entry.orderItems > 1
            ? "\(entry.sold). \(entry.orderPulled) of \(entry.orderItems) items of its order pulled."
            : entry.sold
    }
}

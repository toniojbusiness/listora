import Core
import DesignSystem
import SwiftUI

/// "Save stickers" for the chosen items (docs/features/pack-check.md, "Saving many stickers"):
/// one choice (a file for each sticker, or one PDF to print), one line of progress, and one
/// summary at the end, with plainly which stickers, if any, were not saved and why.
struct StickerBulkSaveSheet: View {
    @Bindable var model: StickerBulkSaveModel
    let saving: StickerSaveModel
    let onDone: @MainActor () -> Void

    var body: some View {
        NavigationStack {
            Group {
                switch model.phase {
                case .choosing: choosing
                case .running: running
                case .finished: finished
                }
            }
            .background(Palette.background)
            .navigationTitle("Save \(StickerBatchSummary.stickers(model.total))")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if model.phase == .running {
                        Button("Stop") { model.stop() }
                            .accessibilityIdentifier("stickers.bulk.stop")
                    } else {
                        Button(model.phase == .finished ? "Done" : "Cancel", action: onDone)
                            .accessibilityIdentifier("stickers.bulk.close")
                    }
                }
            }
        }
        .interactiveDismissDisabled(model.phase == .running)
        // A sheet over the app: its own host asks for the folder from here, and its own note says
        // where to look when Files does not open.
        .modifier(StickerSaveHost(model: saving))
        .toast(Bindable(saving).toast)
    }

    // MARK: Choosing

    private var choosing: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    SectionHeader("What to save")
                    choice(
                        .files,
                        title: "A file for each sticker",
                        detail: "Each one goes in its client's folder, named by the number of its code: "
                            + "\(StickerFilePlace(clientCode: "JR008", sku: "").path()).",
                    )
                    choice(
                        .onePDF,
                        title: "One PDF to print",
                        detail: "All of them in one file, in code order, client by client, in your label size "
                            + "(\(saving.format.name)).",
                    )
                }
                .cardStyle(.flat)
                Label {
                    Text(whereLine)
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: "folder").foregroundStyle(Palette.textSecondary)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("stickers.bulk.where")
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .bottomActionBar {
            Button(startTitle, systemImage: "square.and.arrow.down") { model.start() }
                .buttonStyle(.listoraPrimary)
                .accessibilityIdentifier("stickers.bulk.start")
        }
    }

    /// The button says how many it saves now: all of them, or the ones still left after a run
    /// that the folder cut short.
    private var startTitle: String {
        let left = model.remaining.count
        return left == model.total
            ? "Save \(StickerBatchSummary.stickers(left))"
            : "Save the other \(StickerBatchSummary.stickers(left))"
    }

    private var whereLine: String {
        if let folderName = saving.folderName {
            "Saved in \(StickerFilePlace.rootFolder), in \(folderName). Nothing of your items changes."
        } else {
            "Listora asks once where to save them. Nothing of your items changes."
        }
    }

    private func choice(_ kind: StickerBulkSaveModel.Kind, title: String, detail: String) -> some View {
        Button { model.kind = kind } label: {
            HStack(alignment: .top, spacing: Spacing.sm) {
                Image(systemName: model.kind == kind ? "largecircle.fill.circle" : "circle")
                    .font(Typography.title3)
                    .foregroundStyle(model.kind == kind ? Palette.brand.color : Palette.textSecondary.color)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(title)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                    Text(detail)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: Layout.minimumTapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(model.kind == kind ? .isSelected : [])
        .accessibilityIdentifier("stickers.bulk.kind.\(kind.rawValue)")
    }

    // MARK: Running

    private var running: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text(model.progressLine)
                .font(Typography.headline)
                .foregroundStyle(Palette.textPrimary)
                .monospacedDigit()
                .accessibilityIdentifier("stickers.bulk.progress")
            ProgressView(value: Double(model.done), total: Double(max(model.inRun, 1)))
                .tint(Palette.brand.color)
                .accessibilityHidden(true)
            Text("Keep the Listora app open until it is through.")
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
        }
        .padding(Spacing.md)
        .frame(maxWidth: Layout.readableWidth)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    // MARK: Finished

    private var finished: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                Banner(
                    headline,
                    message: model.summary,
                    tone: isWhole ? .success : .actionNeeded,
                    identifier: "stickers.bulk.summary",
                )
                if model.isPrinted {
                    Banner(
                        "Sent to the printer",
                        message: nil,
                        tone: .success,
                        identifier: "stickers.bulk.printed",
                    )
                }
                if model.notReached > 0 {
                    note(
                        "\(StickerBatchSummary.stickers(model.notReached)) "
                            + "\(model.notReached == 1 ? "was" : "were") not saved, because you stopped.",
                        identifier: "stickers.bulk.notReached",
                    )
                }
                if !model.savedBeside.isEmpty {
                    list(
                        "Saved beside a file of the same name that is not that item's sticker, which Listora "
                            + "left as it is",
                        rows: model.savedBeside.map { Row(id: $0.path, name: $0.path, detail: nil) },
                        identifier: "stickers.bulk.beside",
                    )
                }
                if !model.failures.isEmpty {
                    list(
                        "Not saved",
                        rows: model.failures.map { Row(id: $0.id, name: $0.name, detail: $0.reason) },
                        identifier: "stickers.bulk.failures",
                    )
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .bottomActionBar {
            if !model.remaining.isEmpty {
                Button(
                    "Try again for \(StickerBatchSummary.stickers(model.remaining.count))",
                    systemImage: "arrow.clockwise",
                ) { model.start() }
                    .buttonStyle(.listoraSecondary)
                    .accessibilityIdentifier("stickers.bulk.retry")
            }
            if model.combined != nil {
                Button("Print", systemImage: "printer") { Task { await model.printCombined() } }
                    .buttonStyle(.listoraSecondary)
                    .disabled(model.isPrinting || !Printer.isAvailable)
                    .accessibilityIdentifier("stickers.bulk.print")
            }
            if model.combined != nil || !model.saved.isEmpty {
                Button("Show in Files", systemImage: "arrow.up.forward.app") { saving.showFolder() }
                    .buttonStyle(.listoraSecondary)
                    .accessibilityIdentifier("stickers.bulk.show")
            }
            Button("Done", action: onDone)
                .buttonStyle(.listoraPrimary)
                .accessibilityIdentifier("stickers.bulk.done")
        }
    }

    /// Every sticker asked for is saved.
    private var isWhole: Bool {
        model.remaining.isEmpty && model.failures.isEmpty
    }

    private var headline: String {
        if isWhole {
            "Saved"
        } else if model.wasStopped {
            "Stopped"
        } else {
            "Some stickers were not saved"
        }
    }

    private func note(_ text: String, identifier: String) -> some View {
        Text(text)
            .font(Typography.body)
            .foregroundStyle(Palette.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
    }

    /// A row of a list in the summary: a name, and under it why, when there is a why.
    private struct Row: Identifiable {
        let id: String
        let name: String
        let detail: String?
    }

    private func list(_ title: String, rows: [Row], identifier: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader(title)
            ForEach(rows) { row in
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(row.name)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                    if let detail = row.detail {
                        Text(detail)
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.textSecondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle(.flat)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

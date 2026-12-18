import Core
import DesignSystem
import SwiftUI

/// Edit, for an item that is already saved: its title and description, its details, condition,
/// and flaws, its measurements, its list price, its cost, and where it was bought, each changed
/// in place as on the review. Save sends what changed; Cancel leaves the item as it was. While
/// the item is for sale on a shop, the screen says that the change is Listora's only. Its photos
/// are moved and removed at once (``ItemPhotosSection``), and so is the haul it is part of
/// ("Edit haul", ``HaulEditView``), so after one of those the way out reads Done.
struct ItemEditView: View {
    @State private var model: ItemEditModel
    /// Runs when the sheet closes: true once a change was saved.
    private let onFinished: @MainActor (Bool) -> Void

    init(model: ItemEditModel, onFinished: @escaping @MainActor (Bool) -> Void) {
        _model = State(initialValue: model)
        self.onFinished = onFinished
    }

    var body: some View {
        NavigationStack {
            content
                .background(Palette.background)
                .navigationTitle("Edit item")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        // A photo or haul change is already saved: with nothing else to save, this is Done.
                        Button(savedAtOnce && !model.hasChanges ? "Done" : "Cancel") { onFinished(savedAtOnce) }
                            .disabled(model.isSaving || model.photos?.isWorking == true)
                            .accessibilityIdentifier("itemEdit.cancel")
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            Task {
                                if await model.save() {
                                    Haptics.play(.success)
                                    onFinished(true)
                                }
                            }
                        }
                        .disabled(!model.canSave)
                        .accessibilityIdentifier("itemEdit.save")
                    }
                }
        }
        .task { await model.load() }
        // After a photo or haul change the sheet closes by its button, so the item's screen reads
        // it again.
        .interactiveDismissDisabled(model.isSaving || model.hasChanges || savedAtOnce)
        .sheet(item: Bindable(model).editingHaul) { haul in
            HaulEditView(model: haul) { saved in
                Task { await model.finishEditingHaul(saved: saved) }
            }
        }
    }

    /// A change to the photos or to the haul reached the server while the sheet was open.
    private var savedAtOnce: Bool {
        model.photos?.changed == true || model.haulChanged
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 6, label: "Loading the item")
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Item unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .editing:
            if let form = model.form {
                fields(form)
            }
        }
    }

    private func fields(_ form: ReviewForm) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                if let failure = model.failure {
                    Banner("Not saved", message: failure, tone: .failed, identifier: "itemEdit.failure")
                }
                if let note = model.shopNote {
                    Banner("Listora only", message: note, tone: .neutral, identifier: "itemEdit.shopNote")
                }
                if let photos = model.photos {
                    ItemPhotosSection(model: photos)
                }
                // The title and description first: on a saved item they are what she comes to change.
                let sections = form.sections
                ForEach(
                    sections.filter { $0.section == .copy } + sections.filter { $0.section != .copy },
                    id: \.section,
                ) { entry in
                    section(entry.section, keys: entry.keys, form: form)
                }
                money
                MeasurementsSection(rows: form.measurementRows) { model.enterMeasurement($0, $1) }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("itemEdit.scroll")
    }

    private func section(_ section: ReviewSection, keys: [ReviewFieldKey], form: ReviewForm) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.large, style: .continuous)
        return VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader(section.title)
            VStack(spacing: 0) {
                ForEach(Array(keys.enumerated()), id: \.element) { index, key in
                    if index > 0 {
                        Divider().overlay(Palette.separator.color).padding(.leading, Spacing.md)
                    }
                    FieldRow(
                        field: form.field(key),
                        draftText: draftText(key),
                        onEdit: { model.beginEditing(key) },
                        onSelect: { model.update(key, to: $0) },
                        onCommit: { model.commitEditing(key) },
                    )
                }
            }
            .background(Palette.surface, in: shape)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Palette.separator, lineWidth: 1))
        }
    }

    /// The list price, the price to stop at, the cost, and where and when it was bought.
    private var money: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("Price and cost")
            PriceField("List price", minorUnits: $model.listPriceCents)
                .accessibilityIdentifier("itemEdit.listPrice")
            PriceField(
                "Don't sell below",
                minorUnits: $model.floorCents,
                hint: "Price drops stop here. Empty it for none.",
            )
            .accessibilityIdentifier("itemEdit.floor")
            if let problem = model.floorProblem {
                Text(problem)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.danger)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("itemEdit.floorProblem")
            }
            if let haul = model.item?.haul {
                Text("Cost: its share of a \(Formatting.money(haul.total)) haul of \(haul.itemCount). "
                    + "Only the haul changes it.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("itemEdit.haulCost")
                Button("Edit haul", systemImage: "pencil") { model.beginEditingHaul() }
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .disabled(model.isSaving)
                    .accessibilityIdentifier("itemEdit.editHaul")
            } else {
                PriceField("Cost", minorUnits: $model.costCents, hint: "What you paid for it.")
                    .accessibilityIdentifier("itemEdit.cost")
            }
            ListoraTextField("Bought at", text: $model.purchaseSource, hint: "The store or the seller, if you like.")
                .accessibilityIdentifier("itemEdit.boughtAt")
            if model.item?.haul == nil {
                boughtOn
            }
        }
    }

    /// The day it was bought: a day to pick once there is one, and a way to have none.
    @ViewBuilder
    private var boughtOn: some View {
        if let day = model.purchaseDate {
            HStack(spacing: Spacing.sm) {
                DatePicker(
                    "Bought on",
                    selection: Binding(get: { day }, set: { model.purchaseDate = $0 }),
                    in: ...Date(),
                    displayedComponents: .date,
                )
                .font(Typography.emphasis)
                .tint(Palette.brand.color)
                .accessibilityIdentifier("itemEdit.boughtOn")
                Button("No day") { model.purchaseDate = nil }
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .accessibilityIdentifier("itemEdit.boughtOn.clear")
            }
        } else {
            Button("Add the day you bought it", systemImage: "calendar") { model.purchaseDate = Date() }
                .buttonStyle(.listora(.secondary, size: .compact))
                .accessibilityIdentifier("itemEdit.boughtOn.add")
        }
    }

    /// The text typed in `key`'s editor, when it is the open one.
    private func draftText(_ key: ReviewFieldKey) -> Binding<String>? {
        guard model.editing?.key == key else { return nil }
        return Binding(
            get: { model.editing?.text ?? "" },
            set: { text in
                if model.editing?.key == key {
                    model.editing?.text = text
                }
            },
        )
    }
}

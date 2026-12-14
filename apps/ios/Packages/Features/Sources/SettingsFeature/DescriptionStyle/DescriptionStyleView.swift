import DesignSystem
import SwiftUI

/// Settings > Listing layout: the instructions Listora's AI follows when it writes the seller's
/// listings. The seller picks one of Listora's layouts to start from, which fills the editor, and
/// makes the instructions theirs there. Their own layout is used on Depop, Poshmark, and Vinted;
/// Listora's default shapes the Depop drafts only. Save keeps the layout on the server; picking
/// Listora's default and saving goes back to it. (The type and its identifiers keep the name
/// "description style", as the API does.)
struct DescriptionStyleView: View {
    @Bindable var model: DescriptionStyleModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                switch model.phase {
                case .loading:
                    ProgressView("Loading your layout…")
                        .frame(maxWidth: .infinity)
                        .padding(.top, Spacing.xl)
                case let .failed(message):
                    Banner(
                        "Your layout couldn't load",
                        message: message,
                        tone: .failed,
                        identifier: "descriptionStyle.loadError",
                    )
                    Button("Try again") { Task { await model.load() } }
                        .buttonStyle(.listora(.secondary, size: .compact))
                        .accessibilityIdentifier("descriptionStyle.retry")
                case .loaded:
                    editor
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Palette.background)
        .navigationTitle("Listing layout")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    Task {
                        if await model.save() {
                            dismiss()
                        }
                    }
                }
                .disabled(!model.canSave)
                .accessibilityIdentifier("descriptionStyle.save")
            }
        }
        .task { await model.load() }
    }

    @ViewBuilder
    private var editor: some View {
        Text(
            "How Listora writes your listings: the layout, the tone, the hashtags. A layout of your own is used "
                + "on Depop, Poshmark, and Vinted; Listora's default shapes your Depop drafts only. New drafts "
                + "follow it; items already analyzed keep their copy. Listora always names every flaw, keeps to "
                + "each site's limits, and adds your measurements and the item's code itself.",
        )
        .font(Typography.subheadline)
        .foregroundStyle(Palette.textSecondary)
        if !model.layouts.isEmpty {
            layoutPicker
        }
        ListoraTextField("Instructions", hint: counterHint) {
            TextField("Instructions", text: $model.draft, axis: .vertical)
                .lineLimit(10 ... 30)
                .accessibilityIdentifier("descriptionStyle.depop")
        }
        if let error = model.saveError {
            Banner("Your layout wasn't saved", message: error, tone: .failed, identifier: "descriptionStyle.saveError")
        }
    }

    /// Listora's layouts, the one the editor holds checked. A tap fills the editor with a layout's
    /// instructions; Save keeps them.
    private var layoutPicker: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("Start from", subtitle: "Pick a layout, then make it yours below.")
            VStack(spacing: 0) {
                ForEach(Array(model.layouts.enumerated()), id: \.element.id) { index, layout in
                    if index > 0 {
                        Divider().overlay(Palette.separator.color)
                    }
                    layoutRow(layout)
                }
            }
            .cardStyle(.flat, padding: 0)
            if model.chosenLayout == nil {
                StatusBadge("Your own words", tone: .neutral)
                    .accessibilityIdentifier("descriptionStyle.custom")
            }
        }
    }

    private func layoutRow(_ layout: DescriptionStyleLayout) -> some View {
        let isChosen = model.chosenLayout?.id == layout.id
        return Button { model.choose(layout) } label: {
            ListRow(layout.name, subtitle: layout.summary) {
                EmptyView()
            } trailing: {
                Image(systemName: "checkmark")
                    .font(Typography.emphasis)
                    .foregroundStyle(Palette.brand.color)
                    .opacity(isChosen ? 1 : 0)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.md)
            .padding(.vertical, Spacing.xs)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.isSaving)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
        .accessibilityIdentifier("descriptionStyle.layout.\(layout.id)")
    }

    private var counterHint: String {
        "\(model.length) of \(DescriptionStyleModel.maxLength) characters"
    }
}

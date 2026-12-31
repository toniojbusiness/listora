import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// "Save sticker" on an item's row or card, without opening the item (docs/features/pack-check.md,
/// "Saving a sticker as a file"): one tap saves the item's sticker as a PDF in the seller's
/// sticker folder. It is not part of the row's own button: a tap on it never opens the item, and
/// VoiceOver and a test reach it by itself.
struct SaveStickerButton: View {
    /// On a photo (white on a dimmed circle), or in a row beside the item's words.
    enum Place {
        case onPhoto
        case inRow
    }

    let item: ItemSummary
    let environment: InventoryEnvironment
    let place: Place
    @State private var isSaving = false

    var body: some View {
        Button {
            guard let saving = environment.stickerSaving, !isSaving else { return }
            isSaving = true
            Task {
                await saving.save(environment.stickerSource(for: item))
                isSaving = false
            }
        } label: {
            ZStack {
                if isSaving {
                    ProgressView()
                        .tint(place == .onPhoto ? Palette.onMedia.color : Palette.brand.color)
                } else {
                    Image(systemName: "square.and.arrow.down")
                        .font(Typography.smallEmphasis)
                        .foregroundStyle(place == .onPhoto ? Palette.onMedia.color : Palette.brand.color)
                        // The glyph's arrow sits low in its box; this centers what the eye sees.
                        .offset(y: -1)
                }
            }
            .frame(width: Self.visibleSide, height: Self.visibleSide)
            .background(
                Circle().fill(place == .onPhoto ? Palette.scrim.color.opacity(0.45) : Palette.brandSoft.color),
            )
            .frame(width: Layout.minimumTapTarget, height: Layout.minimumTapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.success, trigger: isSaving) { was, now in was && !now }
        .help("Save sticker")
        .accessibilityLabel("Save sticker, \(ItemName.display(title: item.title, clientCode: item.clientCode))")
        .accessibilityIdentifier("inventory.saveSticker.\(item.sku)")
    }

    /// The circle's side; the tap target around it is the system's minimum.
    static let visibleSide: CGFloat = 34
}

/// The place on an item's row or card that its "Save sticker" button takes: an empty square the
/// size of the button's tap target, so the row leaves room for it. The button itself is laid over
/// the row from outside (``SwiftUI/View/saveStickerButton(for:in:place:)``), which also says
/// whether there is a button at all: without one the slot takes no room.
struct SaveStickerSlot: View {
    @Environment(\.offersStickerSaving) private var isOffered

    var body: some View {
        if isOffered {
            Color.clear
                .frame(width: Layout.minimumTapTarget, height: Layout.minimumTapTarget)
                .anchorPreference(key: SaveStickerSlotKey.self, value: .bounds) { $0 }
                .accessibilityHidden(true)
        }
    }
}

private struct SaveStickerSlotKey: PreferenceKey {
    static let defaultValue: Anchor<CGRect>? = nil

    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        value = value ?? nextValue()
    }
}

extension EnvironmentValues {
    /// Whether the rows under this view leave room for a "Save sticker" button.
    @Entry fileprivate var offersStickerSaving = false
}

extension View {
    /// Lays the item's "Save sticker" button over this row or card, in the row's
    /// ``SaveStickerSlot``. A row that shows no slot (while choosing items) gets no button, and
    /// where saving stickers was not handed over no row has one.
    func saveStickerButton(
        for item: ItemSummary,
        in environment: InventoryEnvironment,
        place: SaveStickerButton.Place,
    ) -> some View {
        self.environment(\.offersStickerSaving, environment.offersStickerSaving)
            .overlayPreferenceValue(SaveStickerSlotKey.self) { slot in
                if let slot {
                    GeometryReader { proxy in
                        let frame = proxy[slot]
                        SaveStickerButton(item: item, environment: environment, place: place)
                            .position(x: frame.midX, y: frame.midY)
                    }
                }
            }
    }
}

extension InventoryEnvironment {
    /// Whether the lists offer "Save sticker" (Pack check handed it over).
    var offersStickerSaving: Bool {
        stickerSaving != nil
    }
}

/// "Save stickers for what's for sale", on a client's page and on My own: every item there that is
/// still for sale, however many pages of them there are, handed to Save stickers, which asks
/// whether to save a file for each or one PDF. The items are read, never written.
struct SaveClientStickersButton: View {
    let environment: InventoryEnvironment
    let scope: ClientScope
    @State private var isReading = false
    @State private var note: String?

    var body: some View {
        Button("Save stickers for what's for sale", systemImage: "square.and.arrow.down") {
            guard !isReading else { return }
            isReading = true
            Task {
                await open()
                isReading = false
            }
        }
        .buttonStyle(.listora(.secondary, size: .compact))
        .disabled(isReading)
        .accessibilityIdentifier("clientInventory.saveStickers")
        if let note {
            Text(note)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("clientInventory.saveStickers.note")
        }
    }

    private func open() async {
        do {
            let stickers = try await environment.stickersForSale(in: scope)
            note = stickers.isEmpty ? "Nothing here is for sale now, so there are no stickers to save." : nil
            environment.stickerSaving?.saveAll(stickers)
        } catch {
            note = "The items could not be read. \(error.message)"
        }
    }
}

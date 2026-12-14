import Core
import DesignSystem
import SwiftUI

/// One item, opened from a clients list: whose it is, its code to change, moving it to another
/// client or to the seller's own, and the item's own screen.
struct ItemSheet: View {
    let item: ClientItem
    let environment: ClientsEnvironment
    @State private var current: ClientItem
    @State private var code: ItemCodeModel?
    @State private var move: ItemMoveModel?
    @Environment(\.dismiss) private var dismiss

    init(item: ClientItem, environment: ClientsEnvironment) {
        self.item = item
        self.environment = environment
        _current = State(initialValue: item)
    }

    private var owner: String {
        switch current.ownership {
        case .client: current.client.map(\.heading) ?? "A client"
        case .own: "My own"
        case .unsorted: "To sort"
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    HStack(alignment: .top, spacing: Spacing.sm) {
                        ItemThumbnail(item: current, side: 88)
                        VStack(alignment: .leading, spacing: Spacing.xs) {
                            Text(current.displayTitle)
                                .font(Typography.title3)
                                .foregroundStyle(Palette.textPrimary)
                            FlowLayout {
                                ItemCodeTag(item: current)
                                if let price = current.priceText {
                                    BrightTag(price, style: .ink)
                                }
                                BrightTag(current.statusLabel, style: current.isSold ? .tone(.success) : .plain)
                            }
                        }
                    }
                    if let code {
                        VStack(alignment: .leading, spacing: Spacing.sm) {
                            SectionHeader("Code")
                            ItemCodeField(model: code) {
                                current = code.item
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: Spacing.sm) {
                        SectionHeader("Belongs to")
                        Text(owner)
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                            .accessibilityIdentifier("clients.item.owner")
                        Button("Move to another client or My own") {
                            move = ItemMoveModel(
                                items: [current],
                                directory: environment.directory,
                                service: environment.service,
                            )
                        }
                        .buttonStyle(.listoraSecondary)
                        .accessibilityIdentifier("clients.item.move")
                    }
                    if let itemScreen = environment.itemScreen {
                        NavigationLink {
                            itemScreen(current.id)
                        } label: {
                            ListRow("Open item", subtitle: "Photos, details, and listings", systemImage: "tag") {
                                Image(systemName: "chevron.right")
                                    .font(Typography.footnote)
                                    .foregroundStyle(Palette.textSecondary)
                            }
                        }
                        .buttonStyle(.plain)
                        .cardStyle(.flat)
                        .accessibilityIdentifier("clients.item.open")
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .navigationTitle(current.code ?? "Item")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("clients.item.done")
                }
            }
            .sheet(item: $move) { model in
                MoveItemsView(model: model) { outcome in
                    moved(outcome)
                }
            }
            .onAppear(perform: followItem)
        }
    }

    /// The code field of a client's item; none for an item that has no client.
    private func followItem() {
        guard let client = current.client.flatMap({ environment.directory.client(id: $0.id) }) else {
            code = nil
            return
        }
        code = ItemCodeModel(
            item: current,
            client: client,
            directory: environment.directory,
            service: environment.service,
        )
    }

    private func moved(_ outcome: ItemMoveOutcome) {
        guard let latest = outcome.moved.first else { return }
        current = latest
        followItem()
    }
}

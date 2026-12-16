import Core
import DesignSystem
import SwiftUI

/// "To sort": the items that are no one's yet, which is every item from before clients existed
/// and any made since without an owner. The seller ticks the ones that belong
/// together and moves them to their client or to My own; each then takes the client's next code
/// or the code already written down. The row leaves the side list once nothing waits here.
struct SortingView: View {
    let environment: ClientsEnvironment
    @State private var list: ClientItemsModel
    @State private var selection = ItemSelection()
    @State private var move: ItemMoveModel?
    @State private var codes: ItemCodesModel?
    /// The codes to ask for once the move sheet has closed: two sheets never open at once.
    @State private var codesAfterMove: ItemCodesModel?
    @State private var toast: Toast?

    init(environment: ClientsEnvironment) {
        self.environment = environment
        _list = State(initialValue: ClientItemsModel(filter: .unsorted, service: environment.service))
    }

    private var directory: ClientDirectoryModel {
        environment.directory
    }

    private var chosen: [ClientItem] {
        selection.chosen(from: list.items)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                ClientPageHeader(
                    scope: .unsorted,
                    subtitle: "These items are no one's yet. "
                        + "Tick the ones that belong together, then move them to their client or to My own.",
                )
                if case let .failed(message) = list.phase {
                    Banner(
                        "Couldn't load these items",
                        message: message,
                        tone: .failed,
                        action: Banner.Action("Try again") { Task { await list.load() } },
                    )
                }
                content
            }
            .padding(Spacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Palette.background)
        .navigationTitle(ClientScope.unsorted.title)
        .navigationBarTitleDisplayMode(.inline)
        // Above the bar, not over it: "2 items moved" must not cover Move while she ticks the next ones.
        .toast($toast)
        .bottomActionBar {
            Button(chosen.isEmpty ? "Move" : chosen.count == 1 ? "Move 1 item" : "Move \(chosen.count) items") {
                move = ItemMoveModel(items: chosen, directory: directory, service: environment.service)
            }
            .buttonStyle(.listoraPrimary)
            .disabled(chosen.isEmpty)
            .accessibilityIdentifier("clients.sort.move")
        }
        .sheet(item: $move) {
            codes = codesAfterMove
            codesAfterMove = nil
        } content: { model in
            MoveItemsView(model: model, onMoved: moved)
        }
        .sheet(item: $codes) { model in
            ItemCodesView(model: model)
        }
        .task(id: directory.itemsRevision) {
            await list.load()
            selection.keep(only: list.items)
        }
        .refreshable {
            await list.load()
            await directory.refresh()
        }
        // The row stays in the side list while this page is open, even once nothing waits.
        .onAppear { directory.isSorting = true }
        .onDisappear { directory.isSorting = false }
    }

    @ViewBuilder
    private var content: some View {
        if list.items.isEmpty {
            switch list.phase {
            case .idle, .loading:
                SkeletonList(count: 4, label: "Loading items")
            case .loaded:
                Banner(
                    "Everything is sorted",
                    message: "Every item is a client's or your own.",
                    tone: .success,
                    identifier: "clients.sort.done",
                )
            case .failed:
                EmptyView()
            }
        } else {
            HStack {
                Text(selection.isEmpty ? "\(list.items.count) to sort" : "\(selection.count) selected")
                    .font(Typography.emphasis)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityIdentifier("clients.sort.count")
                Spacer()
                Button(selection.count == list.items.count ? "Clear" : "Select all") {
                    if selection.count == list.items.count {
                        selection.clear()
                    } else {
                        selection.selectAll(list.items)
                    }
                }
                .buttonStyle(.listora(.tertiary, size: .compact))
                .accessibilityIdentifier("clients.sort.selectAll")
            }
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(list.items) { item in
                    let tick = ItemTick(isSelected: selection.contains(item))
                    ItemButton(item: item, tick: tick) {
                        selection.toggle(item)
                    } label: {
                        LinedUpItemRow(item: item, tick: tick)
                    }
                    if item.id != list.items.last?.id {
                        Divider().overlay(Palette.separator.color)
                    }
                }
            }
            .padding(.horizontal, Spacing.sm)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: Radius.medium, style: .continuous))
            .sensoryFeedback(.selection, trigger: selection)
            if list.isCutShort {
                Text("Showing the first \(ClientItemsModel.maxItems) items. Sort these to see the rest.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
            }
        }
    }

    /// The items left the list. Those that went to a client without a code get their codes next.
    private func moved(_ outcome: ItemMoveOutcome) {
        selection.clear()
        list.replace(outcome.moved)
        toast = Toast(outcome.summary)
        let waiting = outcome.itemsNeedingCode
        if let client = outcome.client, !waiting.isEmpty {
            codesAfterMove = ItemCodesModel(
                items: waiting,
                client: client,
                directory: directory,
                service: environment.service,
            )
        }
    }
}

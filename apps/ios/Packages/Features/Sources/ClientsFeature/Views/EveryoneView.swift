import Core
import DesignSystem
import SwiftUI

/// "Everyone": every client's items and the seller's own lined up together for cross-checking,
/// a group per client by number, each client's items by code, as the server sorts them: client
/// number, name, code, item, price, status. Tapping an item opens its code and whose it is.
struct EveryoneView: View {
    let environment: ClientsEnvironment
    @State private var model: EveryoneModel
    @State private var opened: ClientItem?

    init(environment: ClientsEnvironment) {
        self.environment = environment
        _model = State(initialValue: EveryoneModel(directory: environment.directory, service: environment.service))
    }

    /// What the lists depend on: the clients as they are, and whether items moved.
    private struct LoadKey: Hashable {
        let clients: [ClientReference]
        let revision: Int
    }

    private var loadKey: LoadKey {
        LoadKey(
            clients: environment.directory.clients.map(\.reference),
            revision: environment.directory.itemsRevision,
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.lg) {
            if let failure = model.failure {
                Banner(
                    "Couldn't load these items",
                    message: failure,
                    tone: .failed,
                    action: Banner.Action("Try again") { Task { await model.load() } },
                )
            }
            ForEach(model.groups) { group in
                VStack(alignment: .leading, spacing: Spacing.xs) {
                    header(group)
                    ItemLines(
                        items: group.items,
                        phase: group.phase,
                        isCutShort: group.scope == .own && model.ownItems.isCutShort,
                        emptyMessage: group.scope == .own ? "None of your own items yet." : "No items yet.",
                    ) { item in
                        opened = item
                    }
                }
            }
            if model.isCutShort {
                Text("Showing the first \(ClientItemsModel.maxItems) of your clients' items.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
            }
        }
        .task(id: loadKey) {
            await model.load()
        }
        .sheet(item: $opened) { item in
            ItemSheet(item: item, environment: environment)
        }
    }

    private func header(_ group: EveryoneModel.Group) -> some View {
        HStack(alignment: .center, spacing: Spacing.xs) {
            if let client = group.scope.client {
                ClientMark(client.color, letters: client.codeLetters, size: .row)
            } else {
                ClientMark(nil, systemImage: "person", size: .row)
            }
            Text(group.scope.client.map { "\($0.label) - \($0.name)" } ?? group.scope.title)
                .font(Typography.title3)
                .foregroundStyle(Palette.textPrimary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.xs)
            if group.phase == .loaded {
                Text(group.items.count == 1 ? "1 item" : "\(group.items.count) items")
                    .font(Typography.metadata)
                    .foregroundStyle(Palette.textSecondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("clients.everyone.\(group.scope.title)")
    }
}

/// A scope's items where no other feature draws them: large photo cards, with a plain list for
/// cross-checking a tap away.
struct ScopeItemsView: View {
    let scope: ClientScope
    let environment: ClientsEnvironment
    @State private var list: ClientItemsModel
    @State private var layout = ItemsLayout.wall
    @State private var opened: ClientItem?

    init(scope: ClientScope, environment: ClientsEnvironment) {
        self.scope = scope
        self.environment = environment
        let filter: ClientItemsFilter = scope.client.map { .client($0.id) } ?? .own
        _list = State(initialValue: ClientItemsModel(filter: filter, service: environment.service))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Picker("Show items as", selection: $layout) {
                ForEach(ItemsLayout.allCases) { layout in
                    Text(layout.title).tag(layout)
                }
            }
            .pickerStyle(.segmented)
            .frame(maxWidth: 280)
            .accessibilityIdentifier("clientPage.layout")
            ItemsListView(list: list, layout: layout) { item in
                opened = item
            }
        }
        .task(id: environment.directory.itemsRevision) {
            await list.load()
        }
        .sheet(item: $opened) { item in
            ItemSheet(item: item, environment: environment)
        }
    }
}

/// One client's items lined up by code, the ones still without a code first: where the seller
/// checks the codes against what is written down and changes one by hand.
struct ClientCodesView: View {
    let client: Client
    let environment: ClientsEnvironment
    @State private var list: ClientItemsModel
    @State private var opened: ClientItem?

    init(client: Client, environment: ClientsEnvironment) {
        self.client = client
        self.environment = environment
        _list = State(initialValue: ClientItemsModel(filter: .client(client.id), service: environment.service))
    }

    /// The client as they are now: their next code moves on as codes are given.
    private var current: Client {
        environment.directory.client(id: client.id) ?? client
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                Text("Tap an item to change its code. The next new item takes \(current.nextCode).")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                ItemsListView(list: list) { item in
                    opened = item
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Palette.background)
        .navigationTitle("\(client.reference.label)'s codes")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: environment.directory.itemsRevision) {
            await list.load()
        }
        .sheet(item: $opened) { item in
            ItemSheet(item: item, environment: environment)
        }
    }
}

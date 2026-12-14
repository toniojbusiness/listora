import Core
import DesignSystem
import SwiftUI

/// The page of one of the side list's rows: a client's, Everyone, My own, or To sort. The head,
/// a client's details, and their signed agreement are this feature's; the sections under them (items, pickups, money,
/// updates) are drawn by the features that own them, through `ClientPageSections`, and a section
/// nobody draws for the scope is left out. Where no feature draws a scope's items, the page shows
/// them itself, so a client's items always fill it.
struct ClientPageView: View {
    let scope: ClientScope
    let environment: ClientsEnvironment
    @State private var editor: ClientEditorModel?
    @State private var showsCodes = false
    @Environment(\.dismiss) private var dismiss

    private var directory: ClientDirectoryModel {
        environment.directory
    }

    /// The scope's client as they are now: edited elsewhere, the page shows the new name.
    private var client: Client? {
        scope.client.flatMap { directory.client(id: $0.id) }
    }

    private var current: ClientScope {
        client.map { .client($0.reference) } ?? scope
    }

    /// The page's client was deleted while it was open.
    private var isGone: Bool {
        scope.client != nil && directory.hasLoaded && client == nil
    }

    var body: some View {
        Group {
            if scope == .unsorted {
                SortingView(environment: environment)
            } else {
                page
            }
        }
        .task {
            await directory.refresh()
        }
        .onChange(of: isGone) { _, gone in
            if gone {
                dismiss()
            }
        }
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                ClientPageHeader(scope: current, subtitle: subtitle)
                if case let .failed(message) = directory.phase {
                    Banner(
                        "Couldn't load your clients",
                        message: message,
                        tone: .failed,
                        action: Banner.Action("Try again") { Task { await directory.refresh() } },
                    )
                }
                if let copy = directory.savedCopy {
                    Banner(
                        SavedCopy.title,
                        message: copy.message(),
                        tone: .neutral,
                        systemImage: SavedCopy.systemImage,
                        action: .init(SavedCopy.retryTitle) { Task { await directory.itemsChanged() } },
                        identifier: "clients.savedCopy",
                    )
                }
                if let client {
                    ClientDetailsCard(client: client) {
                        editor = ClientEditorModel(client: client, directory: directory, service: environment.service)
                    } onCheckCodes: {
                        showsCodes = true
                    }
                    AgreementSection(clientID: client.id, environment: environment)
                        .id(client.id)
                }
                if scope == .everyone {
                    everyone
                } else {
                    scoped
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Palette.background)
        .navigationTitle(current.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == .everyone {
                ToolbarItem(placement: .primaryAction) {
                    Button("Add client", systemImage: "plus", action: addClient)
                        .accessibilityIdentifier("clients.add")
                }
            }
        }
        .navigationDestination(isPresented: $showsCodes) {
            if let client {
                ClientCodesView(client: client, environment: environment)
            }
        }
        .sheet(item: $editor) { model in
            ClientEditorView(model: model)
        }
        .refreshable {
            await directory.itemsChanged()
        }
    }

    private var subtitle: String? {
        guard directory.hasLoaded else { return nil }
        let count = directory.itemCount(in: current)
        let items = count == 1 ? "1 item" : "\(count) items"
        switch scope {
        case .everyone:
            let clients = directory.clients.count
            return "\(clients == 1 ? "1 client" : "\(clients) clients") · \(items)"
        case .client:
            return items
        case .own:
            return "\(items) · Yours alone: no code, no split"
        case .unsorted:
            return nil
        }
    }

    private func addClient() {
        editor = ClientEditorModel(client: nil, directory: directory, service: environment.service)
    }

    /// Everyone: every client's items and the seller's own, lined up, then what the other
    /// features say about all the clients together.
    @ViewBuilder
    private var everyone: some View {
        if directory.hasLoaded, directory.clients.isEmpty {
            NoClientsCard(onAdd: addClient)
        }
        if directory.hasLoaded {
            EveryoneView(environment: environment)
        }
        ForEach(environment.sections.views(for: .everyone).filter { $0.section != .inventory }, id: \.section) {
            $0.view
        }
    }

    /// One client's page, or My own: each registered section in page order. The items come first:
    /// the Inventory feature's section when it draws one, otherwise the page's own.
    @ViewBuilder
    private var scoped: some View {
        let sections = environment.sections.views(for: current)
        if !sections.contains(where: { $0.section == .inventory }) {
            ScopeItemsView(scope: current, environment: environment)
        }
        ForEach(sections, id: \.section) { section in
            section.view
        }
    }
}

/// What Everyone says before the first client: what a client is, and the way to add one.
struct NoClientsCard: View {
    let onAdd: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("No clients yet")
                .font(Typography.title3)
                .foregroundStyle(Palette.textPrimary)
            Text(
                "A client is someone whose items you sell for them. Each gets a number, "
                    + "code letters for their items, and a color of their own.",
            )
            .font(Typography.subheadline)
            .foregroundStyle(Palette.textSecondary)
            Button("Add your first client", systemImage: "plus", action: onAdd)
                .buttonStyle(.listora(.primary, size: .compact))
                .accessibilityIdentifier("clients.addFirst")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle()
    }
}

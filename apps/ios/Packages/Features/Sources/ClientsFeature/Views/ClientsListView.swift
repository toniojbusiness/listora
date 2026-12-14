import Core
import DesignSystem
import SwiftUI

/// Settings > Business > Clients: Everyone, each client by number, My own, and To sort while
/// anything waits there, as the sidebar of a wide window lists them. In a narrow window it is the
/// way to a client's page. A client's name shows on their own page, as the seller keeps them:
/// by number first.
struct ClientsListView: View {
    let environment: ClientsEnvironment
    @State private var editor: ClientEditorModel?

    private var directory: ClientDirectoryModel {
        environment.directory
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                if case let .failed(message) = directory.phase {
                    Banner(
                        "Couldn't load your clients",
                        message: message,
                        tone: .failed,
                        action: Banner.Action("Try again") { Task { await directory.refresh() } },
                        identifier: "clients.list.failure",
                    )
                }
                if directory.hasLoaded {
                    rows
                    Button("Add client", systemImage: "plus", action: addClient)
                        .buttonStyle(.listoraPrimary)
                        .accessibilityIdentifier("clients.list.add")
                } else if directory.phase == .loading || directory.phase == .idle {
                    SkeletonList(count: 4, label: "Loading clients")
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Clients")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await directory.refresh()
        }
        .refreshable {
            await directory.refresh()
        }
        .sheet(item: $editor) { model in
            ClientEditorView(model: model)
        }
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            ForEach(directory.entries, id: \.key) { scope in
                NavigationLink {
                    ClientPageView(scope: scope, environment: environment)
                } label: {
                    ListRow(scope.title, subtitle: subtitle(for: scope)) {
                        mark(for: scope)
                    } trailing: {
                        Image(systemName: "chevron.right")
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                            .accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
                .cardStyle(.flat, padding: Spacing.sm)
                .accessibilityIdentifier("clients.list.\(scope.title)")
            }
        }
    }

    private func subtitle(for scope: ClientScope) -> String {
        let count = directory.itemCount(in: scope)
        let items = count == 1 ? "1 item" : "\(count) items"
        return switch scope {
        case .everyone: "Every client's items and your own, lined up"
        case let .client(client): "\(client.codeLetters) · \(items)"
        case .own: items
        case .unsorted: "\(items) waiting for a client or My own"
        }
    }

    @ViewBuilder
    private func mark(for scope: ClientScope) -> some View {
        switch scope {
        case let .client(client): ClientMark(client.color, letters: client.codeLetters, size: .row)
        case .everyone: ClientMark(nil, systemImage: "person.2", size: .row)
        case .own: ClientMark(nil, systemImage: "person", size: .row)
        case .unsorted: ClientMark(nil, systemImage: "tray", size: .row)
        }
    }

    private func addClient() {
        editor = ClientEditorModel(client: nil, directory: directory, service: environment.service)
    }
}

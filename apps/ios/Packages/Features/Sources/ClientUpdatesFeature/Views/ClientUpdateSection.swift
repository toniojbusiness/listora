import Core
import DesignSystem
import SwiftUI

/// The `updates` section of one client's page: whether they are due an update, the update in one
/// line, the last one sent, and the way to the written message.
struct ClientUpdateSection: View {
    let environment: ClientUpdatesEnvironment
    let client: ClientReference
    @State private var model: ClientUpdateModel

    init(environment: ClientUpdatesEnvironment, client: ClientReference) {
        self.environment = environment
        self.client = client
        _model = State(initialValue: environment.makeUpdateModel(client: client))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Update", subtitle: subtitle)
            VStack(alignment: .leading, spacing: Spacing.sm) {
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle()
        }
        .task(id: client.id) { await model.load() }
        // A container, so each element inside keeps its own identifier: set on a plain stack,
        // the section's name replaced every one of theirs.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("clientUpdate.section")
    }

    /// Under the heading: when the copy shown was saved, with no connection (the page's own
    /// banner says the connection is gone); otherwise what an update is.
    private var subtitle: String {
        model.savedCopy?.lastUpdated() ?? "Written for you. You send it from your own number or mail."
    }

    @ViewBuilder
    private var content: some View {
        if let update = model.update {
            UpdateStanding(cadence: update.cadence, due: update.due)
            Text(update.summary)
                .font(Typography.headline)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("clientUpdate.summary")
            Text(update.sent.first?.line ?? "No update sent yet.")
                .font(Typography.metadata)
                .foregroundStyle(Palette.textSecondary)
                .accessibilityIdentifier("clientUpdate.lastSent")
            NavigationLink {
                ClientUpdateView(environment: environment, model: model)
            } label: {
                Label("Send update", systemImage: "paperplane")
            }
            .buttonStyle(.listora(update.due.isDue ? .primary : .secondary, size: .compact))
            .accessibilityIdentifier("clientUpdate.send")
        } else {
            switch model.phase {
            case let .failed(message):
                Text(message)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(.listora(.secondary, size: .compact))
            case .signedOut:
                Button("Sign in to see \(client.label)'s update", action: environment.onSignIn)
                    .buttonStyle(.listora(.secondary, size: .compact))
            case .loading, .loaded:
                SkeletonRow()
                    .accessibilityLabel("Loading the update")
            }
        }
    }
}

/// The `updates` section of the "Everyone" page: who is due an update, and the way to all.
struct EveryoneUpdatesSection: View {
    let environment: ClientUpdatesEnvironment

    var body: some View {
        let model = environment.overview
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Client updates",
                subtitle: model.savedCopy?.lastUpdated() ?? "Weekly, or before payday, as each client chose.",
            )
            VStack(alignment: .leading, spacing: Spacing.sm) {
                if let list = model.list {
                    if model.due.isEmpty {
                        Text(list.clients.isEmpty ? "No clients to write to yet." : "No update is due.")
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.textSecondary)
                            .accessibilityIdentifier("everyoneUpdates.none")
                    }
                    ClientUpdateRows(environment: environment, clients: model.due)
                    if !list.clients.isEmpty {
                        Divider()
                        NavigationLink("All client updates") {
                            ClientUpdatesListView(environment: environment)
                        }
                        .font(Typography.emphasis)
                        .foregroundStyle(Palette.brand)
                        .frame(minHeight: Layout.minimumTapTarget)
                        .accessibilityIdentifier("everyoneUpdates.all")
                    }
                } else if case let .failed(message) = model.phase {
                    Text(message)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Try again") { Task { await model.load() } }
                        .buttonStyle(.listora(.secondary, size: .compact))
                } else if model.phase == .signedOut {
                    Button("Sign in to see who is due an update", action: environment.onSignIn)
                        .buttonStyle(.listora(.secondary, size: .compact))
                } else {
                    SkeletonRow()
                        .accessibilityLabel("Loading client updates")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle()
        }
        .task { await model.load() }
        // A container, so each element inside keeps its own identifier: set on a plain stack,
        // the section's name replaced every one of theirs.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("everyoneUpdates.section")
    }
}

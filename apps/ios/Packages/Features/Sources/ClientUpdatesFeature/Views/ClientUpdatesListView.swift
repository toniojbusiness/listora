import Core
import DesignSystem
import SwiftUI

/// Settings > Business > Client updates: every client with their update in one line, the ones
/// due first. A row opens the client's written update.
struct ClientUpdatesListView: View {
    let environment: ClientUpdatesEnvironment

    private var model: ClientUpdatesModel {
        environment.overview
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                if case let .failed(message) = model.phase {
                    Banner(
                        "Couldn't load your client updates",
                        message: message,
                        tone: .failed,
                        action: Banner.Action("Try again") { Task { await model.load() } },
                        identifier: "clientUpdates.failure",
                    )
                } else if let copy = model.savedCopy {
                    Banner(
                        SavedCopy.title,
                        message: copy.message(),
                        tone: .neutral,
                        systemImage: SavedCopy.systemImage,
                        action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                        identifier: "clientUpdates.savedCopy",
                    )
                }
                if let list = model.list {
                    if list.clients.isEmpty {
                        NoClientsToUpdateCard()
                    } else {
                        Text(heading(for: list))
                            .font(Typography.title3)
                            .foregroundStyle(Palette.textPrimary)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("clientUpdates.heading")
                        VStack(alignment: .leading, spacing: Spacing.sm) {
                            ClientUpdateRows(environment: environment, clients: list.clients)
                        }
                        .cardStyle()
                        Text(
                            "Each update is written for you. You send it from your own number or mail; "
                                + "Listora never sends anything itself.",
                        )
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    }
                } else if model.phase == .signedOut {
                    Button("Sign in to see your client updates", action: environment.onSignIn)
                        .buttonStyle(.listoraSecondary)
                } else if model.phase == .loading {
                    SkeletonList(count: 4, label: "Loading client updates")
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Client updates")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
        .refreshable { await model.load() }
    }

    private func heading(for list: ClientUpdatesList) -> String {
        switch list.dueCount {
        case 0: "No update is due"
        case 1: "1 client is due an update"
        default: "\(list.dueCount) clients are due an update"
        }
    }
}

/// Clients as rows, each opening that client's written update: the client by number with their
/// color, the update in one line, and whether one is due.
struct ClientUpdateRows: View {
    let environment: ClientUpdatesEnvironment
    let clients: [ClientUpdateSummary]

    var body: some View {
        ForEach(Array(clients.enumerated()), id: \.element.id) { index, row in
            if index > 0 {
                Divider()
            }
            NavigationLink {
                ClientUpdateScreen(environment: environment, client: row.client)
            } label: {
                HStack(alignment: .center, spacing: Spacing.sm) {
                    ClientMark(
                        ClientColor.named(row.client.colorName, clientNumber: row.client.number),
                        letters: row.client.codeLetters,
                        size: .row,
                    )
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.client.label)
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                        Text(row.summary)
                            .font(Typography.metadata)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        StatusLabel(row.due.label, tone: row.due.isDue ? .actionNeeded : .neutral)
                    }
                    Spacer(minLength: Spacing.sm)
                    Image(systemName: "chevron.right")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: Layout.minimumTapTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("clientUpdates.row.\(row.client.number)")
        }
    }
}

/// A client's update opened from a list: a screen with a model of its own.
struct ClientUpdateScreen: View {
    let environment: ClientUpdatesEnvironment
    @State private var model: ClientUpdateModel

    init(environment: ClientUpdatesEnvironment, client: ClientReference) {
        self.environment = environment
        _model = State(initialValue: environment.makeUpdateModel(client: client))
    }

    var body: some View {
        ClientUpdateView(environment: environment, model: model)
    }
}

/// What the list says before the first client.
private struct NoClientsToUpdateCard: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            Text("No clients to write to yet")
                .font(Typography.title3)
                .foregroundStyle(Palette.textPrimary)
            Text(
                "Add a client under Clients, with their phone number or email address. "
                    + "Their update is then written here, weekly or before payday, for you to send.",
            )
            .font(Typography.subheadline)
            .foregroundStyle(Palette.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle()
        .accessibilityIdentifier("clientUpdates.empty")
    }
}

import DesignSystem
import SwiftUI

/// The pickups as a screen of their own: every client's (Settings > Business > Pickups), or one
/// client's (opened from a Today card about their pickup). Pushed on the navigation stack of
/// whatever opened it.
struct PickupsScreen: View {
    private let environment: PickupsEnvironment
    @State private var model: PickupClockModel
    @State private var showsNewPickup = false

    init(environment: PickupsEnvironment, clientID: String?) {
        self.environment = environment
        _model = State(initialValue: environment.makeClockModel(clientID: clientID))
    }

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if canAddPickup {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            showsNewPickup = true
                        } label: {
                            Label("New pickup", systemImage: "plus")
                        }
                        .accessibilityIdentifier("pickups.new")
                    }
                }
            }
            .task {
                await model.load()
                await model.loadClients()
            }
            .sheet(isPresented: $showsNewPickup) {
                NewPickupSheet(model: model)
            }
    }

    /// "Pickups", or "Client 1's pickups" once a client's own are loaded.
    private var title: String {
        guard model.clientID != nil, let client = model.pickups.first?.client else { return "Pickups" }
        return "\(client.label)'s pickups"
    }

    /// Not from a saved copy: a new pickup is saved on Listora, and the banner says so.
    private var canAddPickup: Bool {
        model.phase == .loaded && model.savedCopy == nil && (model.clientID != nil || !model.clients.isEmpty)
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 3, label: "Loading pickups")
        case .signedOut:
            EmptyStateView(
                systemImage: "bag",
                title: "Sign in to see your pickups",
                message: "Pickups show each client's 90 days: what to list, and what goes back.",
                action: .init("Sign in", systemImage: "person.crop.circle", handler: environment.onSignIn),
            )
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Pickups are unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .loaded:
            if model.isEmpty {
                EmptyStateView(
                    systemImage: "bag",
                    title: "No pickups yet",
                    message: "Add a pickup the day you collect a bag from a client. Its 90 days start then: "
                        + "2 weeks to list, a heads-up at day 75, and what hasn't sold goes back at day 90.",
                    action: canAddPickup
                        ? .init("New pickup", systemImage: "plus", handler: { showsNewPickup = true })
                        : nil,
                )
                .accessibilityIdentifier("pickups.noPickups")
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.lg) {
                        PickupsSavedCopyBanner(copy: model.savedCopy) { Task { await model.load() } }
                        PickupsContent(environment: environment, model: model)
                    }
                    .padding(Spacing.md)
                    .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await model.load() }
            }
        }
    }
}

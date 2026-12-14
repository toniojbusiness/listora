import DesignSystem
import SwiftUI

/// The `pickups` section of a client's page: "New pickup", then the client's clock. It sits in
/// the page's own scroll view, so it never scrolls by itself, and it reads the server each time
/// the page shows it.
struct PickupsSection: View {
    private let environment: PickupsEnvironment
    @State private var model: PickupClockModel
    @State private var showsNewPickup = false

    init(environment: PickupsEnvironment, clientID: String?) {
        self.environment = environment
        _model = State(initialValue: environment.makeClockModel(clientID: clientID))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("Pickups", action: newPickupAction)
            switch model.phase {
            case .loading:
                SkeletonRow()
                    .cardStyle(.flat)
                    .accessibilityLabel("Loading pickups")
            case .signedOut:
                EmptyView()
            case let .failed(message):
                Banner(
                    "Pickups are unavailable",
                    message: message,
                    tone: .failed,
                    action: .init("Try again") { Task { await model.load() } },
                )
            case .loaded:
                PickupsContent(environment: environment, model: model)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("pickups.section")
        .task {
            await model.load()
            await model.loadClients()
        }
        .sheet(isPresented: $showsNewPickup) {
            NewPickupSheet(model: model)
        }
    }

    /// "New pickup", once the clock is loaded; on the Everyone page, once there is a client to
    /// make one for.
    private var newPickupAction: SectionHeader.Action? {
        guard model.phase == .loaded, model.clientID != nil || !model.clients.isEmpty else { return nil }
        return .init("New pickup") { showsNewPickup = true }
    }
}

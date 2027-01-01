import DesignSystem
import SwiftUI

/// One pickup: its dates and days left, then every item that came in it. An item still with the
/// seller can be given back from here on any day, not only once its 90 days ended. The pickup's
/// day can be moved, and a pickup nothing came in can be deleted.
struct PickupDetailView: View {
    private let environment: PickupsEnvironment
    @State private var model: PickupDetailModel
    @State private var asking: PickupRemovals.Ask?
    @State private var changesDay = false
    @State private var newDay = Date()
    @State private var deletion: RemovalConfirmation?
    @Environment(\.dismiss) private var dismiss

    init(environment: PickupsEnvironment, pickupID: String, clientID: String) {
        self.environment = environment
        _model = State(initialValue: environment.makeDetailModel(pickupID: pickupID, clientID: clientID))
    }

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle(model.pickup?.title ?? "Pickup")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let pickup = model.pickup {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Button("Change the day", systemImage: "calendar") {
                                newDay = PickupDay.pickerDate(pickup.day) ?? Date()
                                changesDay = true
                            }
                            if pickup.isEmpty {
                                Button("Delete pickup", systemImage: "trash", role: .destructive) {
                                    deletion = PickupRemovals.deletePickup
                                }
                            }
                        } label: {
                            Label("More", systemImage: "ellipsis.circle")
                        }
                        .accessibilityIdentifier("pickups.detail.more")
                    }
                }
            }
            .task { await model.load() }
            .sheet(isPresented: $changesDay) { daySheet }
            .removalConfirmation($deletion) { _ in
                Task {
                    if await model.delete() {
                        dismiss()
                    }
                }
            }
            .removalConfirmation(for: $asking, asking: PickupRemovals.confirmation) { ask, _ in
                Task { await model.returnItem(ask.item) }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 4, label: "Loading the pickup")
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "This pickup is unavailable",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .loaded:
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    PickupsSavedCopyBanner(copy: model.savedCopy) { Task { await model.load() } }
                    if let pickup = model.pickup {
                        PickupCardView(pickup: pickup, showsClient: true)
                    }
                    if let message = model.changeError {
                        Banner(
                            "That didn't go through",
                            message: message,
                            tone: .failed,
                            onDismiss: { model.changeError = nil },
                        )
                    }
                    ReturnNotices(returns: model.returns) { Task { await model.undoLastReturn() } }
                    items
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .refreshable { await model.load() }
        }
    }

    @ViewBuilder
    private var items: some View {
        if model.items.isEmpty {
            Text("Nothing came in this pickup yet. Items you add for this client and pickup show here.")
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("pickups.detail.empty")
        }
        if !model.itemsOut.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                SectionHeader("Still with you", subtitle: "Tap Returned when you hand one back.")
                ForEach(model.itemsOut) { item in
                    row(item, action: .giveBack)
                }
            }
        }
        if !model.itemsDone.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                SectionHeader("Sold or returned")
                ForEach(model.itemsDone) { item in
                    row(item, action: item.stillUp == nil ? nil : .takeDown)
                }
            }
        }
    }

    private func row(_ item: PickupItemContent, action: PickupItemAction?) -> some View {
        PickupItemRow(
            item: item,
            showsClient: false,
            action: action,
            isBusy: model.returns.busyItemID == item.id,
            destination: environment.itemDestination,
        ) { item in
            if let action {
                asking = PickupRemovals.Ask(item: item, action: action)
            }
        }
    }

    private var daySheet: some View {
        NavigationStack {
            Form {
                Section {
                    DatePicker("Pickup day", selection: $newDay, in: ...Date(), displayedComponents: .date)
                        .accessibilityIdentifier("pickups.detail.day")
                } footer: {
                    Text("Every date of this pickup's 90 days moves with it.")
                        .pickupFormFooter()
                }
                .listRowBackground(Palette.surface.color)
            }
            .pickupFormStyle()
            .navigationTitle("Change the day")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { changesDay = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            _ = await model.changeDay(to: newDay)
                            changesDay = false
                        }
                    }
                    .disabled(model.isSaving)
                    .accessibilityIdentifier("pickups.detail.saveDay")
                }
            }
        }
        .presentationDetents([.medium])
    }
}

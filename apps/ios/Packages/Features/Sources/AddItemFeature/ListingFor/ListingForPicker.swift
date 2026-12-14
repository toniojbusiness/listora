import Core
import DesignSystem
import SwiftUI

/// The "Listing for" choice: the seller's own, or a client and the pickup the bag came in. A
/// client's newest pickup is chosen with them; the clients show from the last read at once and
/// are read again while the sheet is open. "New pickup today" starts the bag's 90 days right
/// here, for a bag the seller has just brought home.
struct ListingForPicker: View {
    let model: ListingForModel
    let onChosen: @MainActor (ListingOwner) -> Void

    @State private var selection: ListingOwner?
    /// The client whose pickups are being read.
    @State private var loadingPickupsOf: String?
    /// The seller picked a pickup themselves: the newest one read no longer replaces it.
    @State private var pickedPickup: Bool
    @Environment(\.dismiss) private var dismiss

    init(model: ListingForModel, current: ListingOwner?, onChosen: @escaping @MainActor (ListingOwner) -> Void) {
        self.model = model
        self.onChosen = onChosen
        _selection = State(initialValue: current)
        _pickedPickup = State(initialValue: current?.client != nil)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    if let problem = model.problem {
                        Banner(
                            "\(problem) These are the clients from the last time Listora was online.",
                            tone: .actionNeeded,
                            identifier: "listingFor.problem",
                        )
                    }
                    ownRow
                    clientRows
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .navigationTitle("Listing for")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("listingFor.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if let selection {
                            onChosen(selection)
                        }
                        dismiss()
                    }
                    .disabled(selection == nil || loadingPickupsOf != nil || model.startingPickupOf != nil)
                    .accessibilityIdentifier("listingFor.done")
                }
            }
            .interactiveDismissDisabled(model.startingPickupOf != nil)
            .task {
                model.dismissPickupProblem()
                await reconcile()
            }
        }
    }

    /// Reads the clients again, and brings what is selected in line with them: a client who is
    /// gone is no longer selected, and neither is a pickup that is gone.
    private func reconcile() async {
        await model.refresh()
        guard let client = selection?.client else { return }
        guard let current = model.clients.first(where: { $0.id == client.id }) else {
            selection = nil
            return
        }
        let pickups = await model.readPickups(of: current)
        guard selection?.client?.id == current.id else { return }
        selection?.client = current
        // Only a read says a pickup is gone; with no internet the one picked stays.
        if let pickups, let picked = selection?.pickup, !pickups.contains(picked) {
            selection?.pickup = nil
        }
    }

    private var ownRow: some View {
        Button {
            selection = .own
        } label: {
            row(
                owner: .own,
                title: "My own",
                subtitle: "Your own stock: no code, no 90-day clock",
                isSelected: selection?.isOwn == true,
            )
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: Radius.medium, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("listingFor.own")
    }

    @ViewBuilder
    private var clientRows: some View {
        if model.clients.isEmpty {
            Text(model.isLoading ? "Checking your clients..." : "No clients yet. Add one under Clients.")
                .font(Typography.callout)
                .foregroundStyle(Palette.textSecondary)
        } else {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                SectionHeader("Clients", subtitle: "Each item takes the client's next code, in the order you add them.")
                VStack(spacing: Spacing.xs) {
                    ForEach(model.clients) { client in
                        clientSection(client)
                    }
                }
            }
        }
    }

    private func clientSection(_ client: ListingClient) -> some View {
        let isSelected = selection?.client?.id == client.id
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                select(client)
            } label: {
                row(
                    owner: .client(client),
                    title: client.label,
                    subtitle: ItemName.line(client.name, client.codeLetters),
                    isSelected: isSelected,
                )
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("listingFor.client.\(client.number)")
            if isSelected {
                Divider().overlay(Palette.separator.color)
                pickupRows(client)
            }
        }
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: Radius.medium, style: .continuous))
    }

    @ViewBuilder
    private func pickupRows(_ client: ListingClient) -> some View {
        let pickups = model.pickups[client.id] ?? []
        VStack(alignment: .leading, spacing: 0) {
            if loadingPickupsOf == client.id {
                HStack(spacing: Spacing.xs) {
                    BrandSpinner(color: Palette.textSecondary)
                    Text("Checking pickups...")
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                }
                .padding(Spacing.sm)
            }
            if model.offersNewPickup(for: client) {
                newPickupRow(client)
                Divider().overlay(Palette.separator.color)
            }
            ForEach(Array(pickups.enumerated()), id: \.element.id) { index, pickup in
                pickupRow(pickup.title(), isSelected: selection?.pickup?.id == pickup.id) {
                    choosePickup(pickup)
                }
                .accessibilityIdentifier("listingFor.pickup.\(index)")
            }
            pickupRow(
                pickups.isEmpty ? "No pickup yet" : "No pickup",
                isSelected: selection?.pickup == nil,
            ) {
                choosePickup(nil)
            }
            .accessibilityIdentifier("listingFor.noPickup")
            if pickups.isEmpty, loadingPickupsOf != client.id {
                Text("A pickup starts the client's 90 days. Items listed without one can join it later.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding([.horizontal, .bottom], Spacing.sm)
            }
        }
    }

    private func pickupRow(_ title: String, isSelected: Bool, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.sm) {
                Image(systemName: isSelected ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(isSelected ? Palette.brand : Palette.textSecondary)
                    .accessibilityHidden(true)
                Text(title)
                    .font(Typography.body)
                    .foregroundStyle(Palette.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Spacing.sm)
            .frame(minHeight: Layout.minimumTapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func row(owner: ListingOwner, title: String, subtitle: String, isSelected: Bool) -> some View {
        ListRow(title, subtitle: subtitle) {
            OwnerMark(owner: owner)
        } trailing: {
            if isSelected {
                Image(systemName: "checkmark")
                    .font(Typography.headline)
                    .foregroundStyle(Palette.brand)
                    .accessibilityHidden(true)
            }
        }
        .padding(Spacing.sm)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    /// Chooses a client with the newest pickup read before, then reads their pickups: the newest
    /// one is theirs unless the seller picks another meanwhile.
    private func select(_ client: ListingClient) {
        guard selection?.client?.id != client.id else { return }
        pickedPickup = false
        selection = .client(client, pickup: model.pickups[client.id]?.first)
        loadingPickupsOf = client.id
        Task {
            let read = await model.readPickups(of: client)
            guard selection?.client?.id == client.id else { return }
            let pickups = read ?? model.pickups[client.id] ?? []
            if !pickedPickup {
                selection?.pickup = pickups.first
            } else if read != nil, let picked = selection?.pickup, !pickups.contains(picked) {
                // The pickup the seller picked meanwhile is gone.
                selection?.pickup = pickups.first
            }
            if loadingPickupsOf == client.id {
                loadingPickupsOf = nil
            }
        }
    }

    private func choosePickup(_ pickup: ListingPickup?) {
        pickedPickup = true
        selection?.pickup = pickup
    }
}

/// "New pickup today" in the choice.
extension ListingForPicker {
    /// "New pickup today": the day the seller took this bag, recorded here so its 90 days start
    /// and its items go in it. It needs Listora; without it the items can join a pickup later.
    private func newPickupRow(_ client: ListingClient) -> some View {
        let isStarting = model.startingPickupOf == client.id
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                startPickup(for: client)
            } label: {
                HStack(spacing: Spacing.sm) {
                    if isStarting {
                        BrandSpinner(color: Palette.brand)
                    } else {
                        Image(systemName: "plus.circle.fill")
                            .foregroundStyle(Palette.brand)
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(isStarting ? "Starting the pickup..." : "New pickup today")
                            .font(Typography.emphasis)
                            .foregroundStyle(Palette.brand)
                        Text("Starts \(client.label)'s 90 days for this bag")
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.horizontal, Spacing.sm)
                .padding(.vertical, Spacing.xs)
                .frame(minHeight: Layout.minimumTapTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(model.startingPickupOf != nil || loadingPickupsOf == client.id)
            .accessibilityIdentifier("listingFor.newPickup")
            if let problem = model.pickupProblem {
                Label(
                    "\(problem) You can list these without a pickup and add them to one later.",
                    systemImage: "exclamationmark.triangle.fill",
                )
                .font(Typography.footnote)
                .foregroundStyle(Palette.danger)
                .fixedSize(horizontal: false, vertical: true)
                .padding([.horizontal, .bottom], Spacing.sm)
                .accessibilityIdentifier("listingFor.newPickup.problem")
            }
        }
    }

    /// Records a pickup of `client` today and chooses it. A client who is gone is no longer
    /// offered, which reading the clients again shows.
    private func startPickup(for client: ListingClient) {
        Task {
            guard let pickup = await model.startPickup(of: client) else {
                if !model.clients.contains(where: { $0.id == client.id }), selection?.client?.id == client.id {
                    selection = nil
                }
                return
            }
            guard selection?.client?.id == client.id else { return }
            pickedPickup = true
            selection?.pickup = pickup
        }
    }
}

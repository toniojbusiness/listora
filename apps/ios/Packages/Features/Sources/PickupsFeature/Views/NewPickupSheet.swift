import Core
import DesignSystem
import SwiftUI

/// "New pickup": the day the seller collected a bag from a client, today unless they change it.
/// Its 90 days count from that day. Where the screen is every client's, the seller also says
/// whose bag it is.
struct NewPickupSheet: View {
    let model: PickupClockModel
    @State private var day = Date()
    @State private var clientID: String?
    @Environment(\.dismiss) private var dismiss

    /// The client the pickup is for: the screen's own, or the one chosen here.
    private var chosenClientID: String? {
        model.clientID ?? clientID ?? model.clients.first?.id
    }

    var body: some View {
        NavigationStack {
            Form {
                if model.clientID == nil {
                    Section {
                        Picker("Client", selection: Binding(get: { chosenClientID }, set: { clientID = $0 })) {
                            ForEach(model.clients) { client in
                                Text("\(client.label) - \(client.name)").tag(Optional(client.id))
                            }
                        }
                        .accessibilityIdentifier("pickups.new.client")
                    } footer: {
                        if model.clients.isEmpty {
                            Text("Add a client first, in Settings > Business > Clients.")
                        }
                    }
                }
                Section {
                    DatePicker("Pickup day", selection: $day, in: ...Date(), displayedComponents: .date)
                        .accessibilityIdentifier("pickups.new.day")
                } footer: {
                    Text(
                        "The day you collected the bag. You have 2 weeks from it to list everything, "
                            + "and what hasn't sold goes back after 90 days.",
                    )
                }
                if let message = model.pickupError {
                    Section {
                        Text(message)
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.danger)
                            .accessibilityIdentifier("pickups.new.error")
                    }
                }
            }
            .navigationTitle("New pickup")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(chosenClientID == nil || model.isSavingPickup)
                        .accessibilityIdentifier("pickups.new.save")
                }
            }
            .onAppear { model.pickupError = nil }
        }
    }

    private func save() {
        guard let chosenClientID else { return }
        Task {
            if await model.createPickup(clientID: chosenClientID, day: day) {
                dismiss()
            }
        }
    }
}

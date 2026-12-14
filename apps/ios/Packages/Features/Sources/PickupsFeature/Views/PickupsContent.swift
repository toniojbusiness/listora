import Core
import DesignSystem
import SwiftUI

/// The loaded clock, top to bottom: what the latest return did, the Give back list, the items
/// given back that are still listed, the ones going back soon, and the pickups. It scrolls with
/// whatever holds it (a client's page, or the Pickups screen).
struct PickupsContent: View {
    let environment: PickupsEnvironment
    let model: PickupClockModel
    /// The item the seller tapped "Returned" on, until they confirm.
    @State private var confirming: PickupItemContent?

    private var showsClient: Bool {
        model.clientID == nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.lg) {
            ReturnNotices(returns: model.returns) { Task { await model.undoLastReturn() } }
            if !model.giveBack.isEmpty {
                itemGroup(
                    "Give back",
                    subtitle: "Their 90 days ended. Tap Returned when you hand one back, and its listing comes down.",
                    items: model.giveBack,
                    action: .giveBack,
                )
                .accessibilityIdentifier("pickups.giveBack")
            }
            if !model.stillListed.isEmpty {
                itemGroup(
                    "Returned, still listed",
                    subtitle: "You gave these back, but a buyer can still buy them until the listing is down.",
                    items: model.stillListed,
                    action: .takeDown,
                )
                .accessibilityIdentifier("pickups.stillListed")
            }
            if !model.headsUp.isEmpty {
                itemGroup(
                    "Going back soon",
                    subtitle: "Drop the price or push them once more.",
                    items: model.headsUp,
                    action: nil,
                )
                .accessibilityIdentifier("pickups.headsUp")
            }
            pickups
        }
        .confirmationDialog(
            confirming.map { "Give \($0.code ?? $0.name) back?" } ?? "",
            isPresented: Binding(get: { confirming != nil }, set: {
                if !$0 {
                    confirming = nil
                }
            }),
            titleVisibility: .visible,
            presenting: confirming,
        ) { item in
            Button("Returned") { Task { await model.returnItem(item) } }
                .accessibilityIdentifier("pickups.confirmReturn")
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Listora records today as the day it went back and takes its listings down.")
        }
    }

    private func itemGroup(
        _ title: String,
        subtitle: String,
        items: [PickupItemContent],
        action: PickupItemAction?,
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader(title, subtitle: subtitle)
            ForEach(items) { item in
                PickupItemRow(
                    item: item,
                    showsClient: showsClient,
                    action: action,
                    isBusy: model.returns.busyItemID == item.id,
                    destination: environment.itemDestination,
                ) { item in
                    switch action {
                    case .giveBack: confirming = item
                    // The item is already given back: this only tries its listings again.
                    case .takeDown: Task { await model.returnItem(item) }
                    case nil: break
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var pickups: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if model.pickups.isEmpty {
                Text("No pickups yet. Add one the day you collect a bag: its 90 days start then.")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("pickups.empty")
            }
            ForEach(model.openPickups) { pickup in
                pickupLink(pickup)
            }
            if !model.finishedPickups.isEmpty {
                SectionHeader("Finished", subtitle: "Everything sold or went back.")
                    .padding(.top, Spacing.xs)
                ForEach(model.finishedPickups) { pickup in
                    pickupLink(pickup)
                }
            }
        }
    }

    private func pickupLink(_ pickup: PickupCardContent) -> some View {
        NavigationLink {
            PickupDetailView(environment: environment, pickupID: pickup.id, clientID: pickup.client.id)
        } label: {
            PickupCardView(pickup: pickup, showsClient: showsClient)
        }
        .buttonStyle(.plain)
    }
}

/// What the latest return did, with its Undo, and why a return or an undo failed.
struct ReturnNotices: View {
    let returns: PickupReturns
    let onUndo: @MainActor () -> Void

    var body: some View {
        if let outcome = returns.last {
            Banner(
                outcome.title,
                message: outcome.message,
                tone: outcome.needsSeller ? .actionNeeded : .success,
                action: .init("Undo", identifier: "pickups.undo", handler: onUndo),
                onDismiss: { returns.dismiss() },
                identifier: "pickups.outcome",
            )
        }
        if let message = returns.failureMessage {
            Banner(
                "That didn't go through",
                message: message,
                tone: .failed,
                onDismiss: { returns.failureMessage = nil },
                identifier: "pickups.error",
            )
        }
    }
}

import Core
import DesignSystem
import SwiftUI

/// A client's update: the words the server wrote, as a text or as an email, with the ways to
/// send it from this device, Copy, and the sent log. The seller reads it and sends it from their
/// own number or mail; nothing leaves from Listora.
struct ClientUpdateView: View {
    let environment: ClientUpdatesEnvironment
    @Bindable var model: ClientUpdateModel
    @State private var toast: Toast?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                head
                content
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Update")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
        .refreshable { await model.load() }
        .sheet(item: $model.draft) { draft in
            environment.device.composeSheet(draft) { outcome in
                Task { await model.finishedComposing(outcome, of: draft.channel) }
            }
        }
        .onChange(of: model.notice) { _, notice in
            // What went wrong stays on the screen as a banner; what went right passes as a toast.
            if let notice, !notice.isFailure {
                toast = Toast(notice.message)
                model.notice = nil
            }
        }
        .toast($toast)
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            Text(model.update?.client.heading ?? model.client.heading)
                .font(Typography.title)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let update = model.update {
                UpdateStanding(cadence: update.cadence, due: update.due)
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        if let update = model.update {
            if let copy = model.savedCopy {
                // The words can be read, opened, and copied; the sent log is kept on Listora.
                Banner(
                    SavedCopy.title,
                    message: "\(copy.message()) \(NeedsInternet.message(for: "Logging an update as sent"))",
                    tone: .neutral,
                    systemImage: SavedCopy.systemImage,
                    action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                    identifier: "clientUpdate.savedCopy",
                )
            }
            if let notice = model.notice, notice.isFailure {
                Banner(
                    notice.message,
                    tone: .failed,
                    action: model.unlogged == nil ? nil : Banner.Action("Log it", identifier: "clientUpdate.logIt") {
                        Task { await model.logUnlogged() }
                    },
                    onDismiss: { model.notice = nil },
                    identifier: "clientUpdate.failure",
                )
            }
            if update.owedIsEstimated {
                Banner(
                    "Their share is an estimate for now",
                    message: "A sale's fees are still estimated, so the update says \"about\". "
                        + "Type the payout the site showed on that sale to make it final.",
                    tone: .actionNeeded,
                    identifier: "clientUpdate.estimated",
                )
            }
            UpdateMessageCard(model: model, update: update)
            SendCard(model: model)
            SentLogCard(model: model, update: update)
            Text(
                "Listora never sends anything itself. You send the update from your own number or mail, "
                    + "and can change the words before you do.",
            )
            .font(Typography.footnote)
            .foregroundStyle(Palette.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
        } else {
            switch model.phase {
            case let .failed(message):
                Banner(
                    "Couldn't load the update",
                    message: message,
                    tone: .failed,
                    action: Banner.Action("Try again") { Task { await model.load() } },
                    identifier: "clientUpdate.loadFailure",
                )
            case .signedOut:
                Button("Sign in to see the update", action: environment.onSignIn)
                    .buttonStyle(.listoraSecondary)
            case .loading, .loaded:
                SkeletonList(count: 4, label: "Loading the update")
            }
        }
    }
}

/// When the client wants their update and whether one is due, as the server says it.
struct UpdateStanding: View {
    let cadence: UpdateCadence
    let due: UpdateDue

    var body: some View {
        FlowLayout(spacing: Spacing.xs) {
            StatusLabel(due.label, tone: due.isDue ? .actionNeeded : .neutral)
                .accessibilityIdentifier("clientUpdate.due")
            Text(cadence.title)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
        }
    }
}

/// The words, as the chosen way sends them, with the choice of way above.
struct UpdateMessageCard: View {
    let model: ClientUpdateModel
    let update: ClientUpdate

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("The message", subtitle: "Written from their sales and items as they are now.")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                FlowLayout(spacing: Spacing.xs) {
                    ForEach(UpdateChannel.allCases, id: \.self) { channel in
                        ChoiceChip(
                            channel.title,
                            systemImage: channel == .text ? "message" : "envelope",
                            isSelected: model.channel == channel,
                        ) {
                            Task { await model.choose(channel) }
                        }
                        .accessibilityIdentifier("clientUpdate.channel.\(channel.rawValue)")
                    }
                }
                if let address = model.way?.address {
                    labelled("To", address)
                        .accessibilityIdentifier("clientUpdate.to")
                }
                if model.channel == .email {
                    labelled("Subject", update.emailSubject)
                        .accessibilityIdentifier("clientUpdate.subject")
                }
                Divider()
                Text(update.words(for: model.channel))
                    .font(Typography.body)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("clientUpdate.words")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle()
        }
    }

    private func labelled(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.xxs) {
            Text("\(label):")
                .foregroundStyle(Palette.textSecondary)
            Text(value)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(Typography.subheadline)
        .accessibilityElement(children: .combine)
    }
}

/// The ways to send the words from this device: opening the message, Copy, and Mark as sent.
struct SendCard: View {
    let model: ClientUpdateModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Send it")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                if let way = model.way {
                    Text(way.detail)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("clientUpdate.way")
                    Button(way.channel.openTitle, systemImage: way.channel == .text ? "message" : "envelope") {
                        Task { await model.open() }
                    }
                    .buttonStyle(.listoraPrimary)
                    .disabled(!way.isAvailable)
                    .accessibilityIdentifier("clientUpdate.open")
                }
                Button("Copy", systemImage: "doc.on.doc") { model.copy() }
                    .buttonStyle(.listoraSecondary)
                    .accessibilityIdentifier("clientUpdate.copy")
                Text("Copy always works: paste the words anywhere, then mark the update as sent.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Mark as sent") { Task { await model.markSent() } }
                    .buttonStyle(.listora(.tertiary, size: .compact))
                    .loading(model.isWorking)
                    .disabled(model.isWorking)
                    .accessibilityIdentifier("clientUpdate.markSent")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle()
        }
    }
}

/// The days the seller sent this client an update, the newest first.
struct SentLogCard: View {
    let model: ClientUpdateModel
    let update: ClientUpdate

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Sent")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                if update.sent.isEmpty {
                    Text("No update sent yet.")
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityIdentifier("clientUpdate.sent.none")
                }
                ForEach(Array(update.sent.enumerated()), id: \.element.id) { index, sent in
                    if index > 0 {
                        Divider()
                    }
                    HStack(alignment: .center, spacing: Spacing.sm) {
                        Text(sent.line)
                            .font(Typography.subheadline)
                            .foregroundStyle(Palette.textPrimary)
                            .fixedSize(horizontal: false, vertical: true)
                            // On the line's words, not the row: a row's identifier would replace
                            // its Undo button's.
                            .accessibilityIdentifier("clientUpdate.sent.\(index)")
                        Spacer(minLength: Spacing.sm)
                        // Only the latest line can be a slip of the finger worth undoing here.
                        if index == 0 {
                            Button("Undo") { Task { await model.remove(sent) } }
                                .buttonStyle(.listora(.destructiveText, size: .compact))
                                .disabled(model.isWorking)
                                .accessibilityLabel("Undo: take \(sent.line) off the log")
                                .accessibilityIdentifier("clientUpdate.sent.undo")
                        }
                    }
                    .frame(minHeight: Layout.minimumTapTarget)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardStyle()
        }
    }
}

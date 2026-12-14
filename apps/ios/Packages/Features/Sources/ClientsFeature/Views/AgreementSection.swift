import DesignSystem
import SwiftUI

/// "Signed agreement" on a client's page (docs/features/clients.md): a plain row to add one, or
/// the one kept with View, Replace, and Remove. It is the only place the agreement shows; the
/// clients' list and Everyone say nothing about it.
struct AgreementSection: View {
    let environment: ClientsEnvironment
    @State private var model: ClientAgreementModel
    @State private var draft: AgreementDraftModel?
    @State private var viewer: AgreementViewerModel?

    init(clientID: String, environment: ClientsEnvironment) {
        self.environment = environment
        _model = State(initialValue: ClientAgreementModel(
            clientID: clientID,
            service: environment.service,
            isSignedIn: environment.isSignedIn,
        ))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Signed agreement")
            content
        }
        .task {
            await model.load()
        }
        .sheet(item: $draft) { draft in
            AgreementDraftView(model: draft, fixturePhotos: environment.agreementFixturePhotos)
        }
        .fullScreenCover(item: $viewer) { viewer in
            AgreementViewerView(model: viewer)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            // The shape of the row that follows, so the page does not jump when it is read.
            SkeletonBlock(width: 180, height: 16)
                .frame(maxWidth: .infinity, minHeight: Layout.minimumTapTarget, alignment: .leading)
                .cardStyle(.flat)
        case let .failed(message):
            Banner(
                "Couldn't load the signed agreement",
                message: message,
                tone: .failed,
                action: Banner.Action("Try again") { Task { await model.load() } },
                identifier: "clientPage.agreement.failure",
            )
        case .loaded:
            if model.hasAgreement {
                AgreementKeptCard(
                    summary: model.summary,
                    removeFailure: model.removeFailure,
                    isRemoving: model.isRemoving,
                    onView: { viewer = model.viewer() },
                    onReplace: { draft = model.draft() },
                    onRemove: { Task { await model.remove() } },
                )
            } else {
                AgreementAddRow { draft = model.draft() }
            }
        }
    }
}

/// A client with no agreement: one plain row.
struct AgreementAddRow: View {
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            ListRow("Add signed agreement", systemImage: "plus") {
                Image(systemName: "chevron.right")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityHidden(true)
            }
        }
        .buttonStyle(.plain)
        .cardStyle(.flat)
        .accessibilityIdentifier("clientPage.agreement.add")
    }
}

/// The agreement kept with a client: how many pages, and View, Replace, and Remove. Remove asks
/// first.
struct AgreementKeptCard: View {
    let summary: String
    let removeFailure: String?
    let isRemoving: Bool
    let onView: @MainActor () -> Void
    let onReplace: @MainActor () -> Void
    let onRemove: @MainActor () -> Void
    @State private var confirmsRemove = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            ListRow(
                summary,
                subtitle: "Kept privately. Only your locked backup holds a copy.",
                systemImage: "doc.text",
            ) {
                EmptyView()
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("clientPage.agreement.summary")
            if let removeFailure {
                Banner(
                    "Couldn't remove the agreement",
                    message: removeFailure,
                    tone: .failed,
                    identifier: "clientPage.agreement.removeFailure",
                )
            }
            AdaptiveStack {
                Button("View", action: onView)
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .accessibilityIdentifier("clientPage.agreement.view")
                Button("Replace", action: onReplace)
                    .buttonStyle(.listora(.tertiary, size: .compact))
                    .accessibilityIdentifier("clientPage.agreement.replace")
                Button("Remove") {
                    confirmsRemove = true
                }
                .buttonStyle(.listora(.destructiveText, size: .compact))
                .loading(isRemoving)
                .accessibilityIdentifier("clientPage.agreement.remove")
                .confirmationDialog(
                    "Remove the signed agreement?",
                    isPresented: $confirmsRemove,
                    titleVisibility: .visible,
                ) {
                    Button("Remove agreement", role: .destructive, action: onRemove)
                    Button("Keep", role: .cancel) {}
                } message: {
                    Text("Its pages are deleted from Listora. A backup you already made keeps its copy.")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle(.flat)
    }
}

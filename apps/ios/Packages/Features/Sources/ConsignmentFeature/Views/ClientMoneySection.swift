import Core
import DesignSystem
import SwiftUI

/// The `money` section of one client's page: what they are owed now, and their statements, the
/// newest month first. A statement opens to its lines, where it is marked paid.
struct ClientMoneySection: View {
    let environment: ConsignmentEnvironment
    let client: ClientReference
    @State private var model: ClientStatementsModel

    /// How many statements the page shows before "All statements".
    private static let previewCount = 4

    init(environment: ConsignmentEnvironment, client: ClientReference) {
        self.environment = environment
        self.client = client
        _model = State(initialValue: environment.makeStatementsModel(clientID: client.id))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Money",
                subtitle: model.savedCopy?.lastUpdated()
                    ?? "Fees and shipping come off each sale first, then the split.",
            )
            VStack(alignment: .leading, spacing: Spacing.sm) {
                content
            }
            .cardStyle()
        }
        .task(id: client.id) { await model.load() }
        // A container, so each element inside keeps its own identifier: set on a plain stack,
        // the section's name replaced every one of theirs.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("clientMoney.section")
    }

    @ViewBuilder
    private var content: some View {
        if let statements = model.statements {
            AmountRow(
                label: "Owed to \(client.label) now",
                amount: ConsignmentFormatting.money(cents: max(0, model.owed?.amountCents ?? 0)),
                weight: .total,
                amountColor: Palette.brand,
                identifier: "clientMoney.owed",
            )
            if case let .failed(message) = model.phase {
                Text(message)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.danger)
            }
            if statements.isEmpty {
                Text("Nothing sold yet. A statement starts with \(client.label)'s first sale.")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("clientMoney.empty")
            }
            StatementRows(
                environment: environment,
                statements: Array(statements.prefix(Self.previewCount)),
            ) {
                Task { await model.load() }
            }
            if statements.count > Self.previewCount {
                Divider()
                NavigationLink("All \(statements.count) statements") {
                    ClientStatementsView(environment: environment, client: client, model: model)
                }
                .font(Typography.emphasis)
                .foregroundStyle(Palette.brand)
                .frame(minHeight: Layout.minimumTapTarget)
                .accessibilityIdentifier("clientMoney.all")
            }
        } else {
            switch model.phase {
            case let .failed(message):
                Text(message)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(.listora(.secondary, size: .compact))
            case .signedOut:
                Button("Sign in to see what \(client.label) is owed", action: environment.onSignIn)
                    .buttonStyle(.listora(.secondary, size: .compact))
            case .loading, .loaded:
                SkeletonRow()
                    .accessibilityLabel("Loading statements")
            }
        }
    }
}

/// A client's statements as rows, each opening its statement.
struct StatementRows: View {
    let environment: ConsignmentEnvironment
    let statements: [StatementSummary]
    let onChanged: @MainActor () -> Void

    var body: some View {
        ForEach(statements, id: \.month) { statement in
            Divider()
            NavigationLink {
                StatementView(
                    environment: environment,
                    clientID: statement.clientId,
                    month: statement.month,
                    onChanged: onChanged,
                )
            } label: {
                HStack(alignment: .center, spacing: Spacing.sm) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(ConsignmentFormatting.monthTitle(statement.month))
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                        Text("\(ConsignmentFormatting.items(statement.totals.lineCount)) on it")
                            .font(Typography.metadata)
                            .foregroundStyle(Palette.textSecondary)
                    }
                    Spacer(minLength: Spacing.sm)
                    StatementStanding(statement: statement)
                    Image(systemName: "chevron.right")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: Layout.minimumTapTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("statements.\(statement.month)")
        }
    }
}

/// Every statement of a client, the newest month first.
struct ClientStatementsView: View {
    let environment: ConsignmentEnvironment
    let client: ClientReference
    let model: ClientStatementsModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                Text(client.heading)
                    .font(Typography.title)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: Spacing.sm) {
                    StatementRows(environment: environment, statements: model.statements ?? []) {
                        Task { await model.load() }
                    }
                }
                .cardStyle()
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Statements")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load() }
    }
}

/// The `money` section of the "Everyone" page: this month's payday and take-home in short, with
/// the way to the Money screen.
struct EveryoneMoneySection: View {
    let environment: ConsignmentEnvironment

    var body: some View {
        let model = environment.overview
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Money",
                subtitle: model.savedCopy.map { "\(model.month.title). \($0.lastUpdated())" } ?? model.month.title,
            )
            VStack(alignment: .leading, spacing: Spacing.sm) {
                if model.isCurrent, let payday = model.payday, let takeHome = model.takeHome {
                    AmountRow(
                        label: "Owed to clients",
                        amount: ConsignmentFormatting.money(payday.owedTotal),
                        weight: .total,
                        amountColor: Palette.brand,
                        identifier: "everyoneMoney.owed",
                    )
                    AmountRow(
                        label: takeHome.estimated ? "Your take-home (estimated)" : "Your take-home",
                        amount: ConsignmentFormatting.money(takeHome.takeHome),
                        identifier: "everyoneMoney.takeHome",
                    )
                } else if case let .failed(message) = model.phase {
                    Text(message)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                } else if model.phase == .signedOut {
                    Button("Sign in to see your money", action: environment.onSignIn)
                        .buttonStyle(.listora(.secondary, size: .compact))
                } else {
                    SkeletonRow()
                        .accessibilityLabel("Loading money")
                }
                Divider()
                NavigationLink("Payday, supplies, and take-home") {
                    MoneyView(environment: environment)
                }
                .font(Typography.emphasis)
                .foregroundStyle(Palette.brand)
                .frame(minHeight: Layout.minimumTapTarget)
                .accessibilityIdentifier("everyoneMoney.open")
            }
            .cardStyle()
        }
        .task { await model.load() }
        // A container, so each element inside keeps its own identifier: set on a plain stack,
        // the section's name replaced every one of theirs.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("everyoneMoney.section")
    }
}

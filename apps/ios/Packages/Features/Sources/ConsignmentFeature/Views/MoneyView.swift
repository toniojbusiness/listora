import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// Settings > Business > Money, for one month at a time: the seller's take-home, what every
/// client is owed (payday), and the supplies log. A client's row opens their statement, where it
/// is marked paid. Every number is the server's.
struct MoneyView: View {
    let environment: ConsignmentEnvironment
    @State private var model: MoneyModel
    /// The width the screen has for its content, measured, so it follows the window.
    @State private var width: CGFloat = 0

    init(environment: ConsignmentEnvironment) {
        self.environment = environment
        _model = State(initialValue: environment.makeMoneyModel())
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                MonthStepper(title: model.month.title, canStepForward: model.canStepForward) { steps in
                    Task { await model.step(steps) }
                }
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .padding(Spacing.md)
        }
        .background(Palette.background)
        .navigationTitle("Money")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
        .refreshable { await model.load() }
        // The Settings row and the "Everyone" page read this month again after a change here.
        .onDisappear { Task { await environment.refresh() } }
    }

    @ViewBuilder
    private var content: some View {
        if model.isCurrent, let takeHome = model.takeHome, let payday = model.payday, let supplies = model.supplies {
            if let copy = model.savedCopy {
                Banner(
                    SavedCopy.title,
                    message: copy.message(),
                    tone: .neutral,
                    systemImage: SavedCopy.systemImage,
                    action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                    identifier: "money.savedCopy",
                )
            }
            if case let .failed(message) = model.phase {
                Banner(
                    "Couldn't refresh",
                    message: message,
                    tone: .failed,
                    action: .init("Retry") { Task { await model.load() } },
                )
            }
            // Side by side where the window is wide enough for two readable columns (an iPad),
            // one under the other elsewhere.
            if MoneyLayout.columns(forWidth: width) > 1 {
                HStack(alignment: .top, spacing: Spacing.lg) {
                    VStack(alignment: .leading, spacing: Spacing.lg) {
                        TakeHomeCard(takeHome: takeHome)
                        suppliesCard(supplies)
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    paydaySection(payday)
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                }
            } else {
                TakeHomeCard(takeHome: takeHome)
                paydaySection(payday)
                suppliesCard(supplies)
            }
        } else {
            LoadPlaceholder(
                phase: model.phase,
                loadingLabel: "Loading money",
                failedTitle: "Money unavailable",
                onSignIn: environment.onSignIn,
            ) {
                Task { await model.load() }
            }
        }
    }

    private func paydaySection(_ payday: Payday) -> some View {
        PaydaySection(payday: payday, environment: environment) {
            Task { await model.load() }
        }
    }

    private func suppliesCard(_ supplies: SuppliesLog) -> some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Supplies")
            NavigationLink {
                SuppliesView(model: model)
            } label: {
                SuppliesSummary(supplies: supplies, year: model.month.year)
                    .cardStyle()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("money.supplies")
        }
    }
}

/// How the Money screen lays its sections out for the width it has: by the window, never the
/// device (docs/features/ios.md).
enum MoneyLayout {
    /// The narrowest a column reads well at: an iPhone's width less the screen's margins.
    static let minimumColumnWidth: CGFloat = 340

    /// Two columns once both fit side by side with the gap between them, else one.
    static func columns(forWidth width: CGFloat) -> Int {
        width >= minimumColumnWidth * 2 + Spacing.lg ? 2 : 1
    }
}

/// The seller's take-home for the month: what they keep of the clients' items, plus the profit of
/// their own, minus supplies. The profit dashboard, Today, and Reports lead with the same figure
/// before supplies ("You keep", docs/features/profit.md).
struct TakeHomeCard: View {
    let takeHome: TakeHome

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Your take-home",
                subtitle: takeHome.estimated
                    ? "Estimated: a sale this month still has estimated fees."
                    : nil,
            )
            VStack(alignment: .leading, spacing: Spacing.sm) {
                AmountRow(
                    label: "Your share of clients' items",
                    amount: ConsignmentFormatting.money(takeHome.sellerShare),
                    note: "\(ConsignmentFormatting.items(takeHome.clientItemsSold)) sold",
                )
                AmountRow(
                    label: "Your own items",
                    amount: ConsignmentFormatting.money(takeHome.ownProfit),
                    note: "\(ConsignmentFormatting.items(takeHome.ownItemsSold)) sold",
                )
                AmountRow(
                    label: "Supplies",
                    amount: ConsignmentFormatting.money(cents: -takeHome.supplies.amountCents),
                )
                Divider()
                AmountRow(
                    label: takeHome.estimated ? "Take-home (estimated)" : "Take-home",
                    amount: ConsignmentFormatting.money(takeHome.takeHome),
                    weight: .total,
                    amountColor: takeHome.takeHome.amountCents < 0 ? Palette.danger : Palette.success,
                    identifier: "money.takeHome",
                )
                Text(
                    "Your clients earned \(ConsignmentFormatting.money(takeHome.clientShare)). "
                        + "Profit, Today, and Reports show what you keep too, before supplies come off.",
                )
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("money.takeHome.note")
            }
            .cardStyle()
        }
    }
}

/// What every client is owed for the month, by client number; a row opens the client's statement.
struct PaydaySection: View {
    let payday: Payday
    let environment: ConsignmentEnvironment
    /// Runs after a statement was paid, undone, or a payout typed, so the totals are read again.
    let onChanged: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Payday", subtitle: subtitle)
            VStack(alignment: .leading, spacing: Spacing.sm) {
                AmountRow(
                    label: "Owed to clients",
                    amount: ConsignmentFormatting.money(payday.owedTotal),
                    weight: .total,
                    identifier: "money.payday.owed",
                )
                if payday.paidTotal.amountCents != 0 {
                    AmountRow(
                        label: "Already paid",
                        amount: ConsignmentFormatting.money(payday.paidTotal),
                        identifier: "money.payday.paid",
                    )
                }
                if payday.clients.isEmpty {
                    Text("No clients yet. Add a client, and what they are owed shows here.")
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityIdentifier("money.payday.empty")
                }
                ForEach(payday.clients, id: \.client.id) { row in
                    Divider()
                    NavigationLink {
                        StatementView(
                            environment: environment,
                            clientID: row.client.id,
                            month: payday.month,
                            payoutMethod: row.payoutMethod?.text,
                            onChanged: onChanged,
                        )
                    } label: {
                        PaydayRow(row: row)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("money.payday.client-\(row.client.number)")
                }
            }
            .cardStyle()
        }
    }

    private var subtitle: String? {
        guard payday.estimatedCount > 0 else { return nil }
        return payday.estimatedCount == 1
            ? "1 sold item still has estimated fees. Type the payout its site showed before paying."
            : "\(payday.estimatedCount) sold items still have estimated fees. "
            + "Type the payout each site showed before paying."
    }
}

/// "Client 1 · Jane Roe", how they are paid, and where their statement stands.
private struct PaydayRow: View {
    let row: PaydayClient

    var body: some View {
        ListRow(row.client.label, subtitle: subtitle) {
            ClientMark(row.client.markColor, letters: row.client.codeLetters, size: .row)
        } trailing: {
            HStack(spacing: Spacing.xs) {
                StatementStanding(statement: row.statement)
                Image(systemName: "chevron.right")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityHidden(true)
            }
        }
    }

    private var subtitle: String {
        [row.client.name, row.payoutMethod?.text].compactMap(\.self).joined(separator: " · ")
    }
}

/// Where a statement stands, in a few words: what is owed, that it was paid and when, or why
/// there is nothing to pay.
struct StatementStanding: View {
    let statement: StatementSummary

    var body: some View {
        VStack(alignment: .trailing, spacing: 2) {
            Text(amount)
                .font(Typography.emphasis)
                .foregroundStyle(Palette.textPrimary)
                .fixedSize()
            StatusBadge(status.label, tone: status.tone, showsIcon: false)
        }
    }

    private var amount: String {
        ConsignmentFormatting.money(statement.payout?.amount ?? statement.totals.clientTotal)
    }

    private var status: (label: String, tone: StatusTone) {
        statement.standing
    }
}

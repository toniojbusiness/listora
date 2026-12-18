import Core
import DesignSystem
import ListoraAPI
import SwiftUI

/// One client's statement for a month: each item sold with its split, any return taken off, and
/// the total owed. An open statement is marked paid here, once no line is still from estimated
/// fees; a line that is says so and takes the payout its site showed. A paid statement shows how
/// and when it was paid, and can be undone. Listora moves no money: the seller pays the client.
struct StatementView: View {
    let environment: ConsignmentEnvironment
    /// How the client is paid ("Venmo @jane"), when the screen before knew it.
    let payoutMethod: String?
    let onChanged: @MainActor () -> Void
    @State private var model: StatementModel
    @State private var paying = false
    @State private var undoing: RemovalConfirmation?
    @State private var typingPayout: PayoutTarget?
    /// The paid statement's payout, open to correct its day or note.
    @State private var editingPayout: EditedPayout?
    @State private var notice: String?

    init(
        environment: ConsignmentEnvironment,
        clientID: String,
        month: String,
        payoutMethod: String? = nil,
        onChanged: @escaping @MainActor () -> Void = {},
    ) {
        self.environment = environment
        self.payoutMethod = payoutMethod
        self.onChanged = onChanged
        _model = State(initialValue: environment.makeStatementModel(clientID: clientID, month: month))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                if let statement = model.statement {
                    details(of: statement)
                } else {
                    LoadPlaceholder(
                        phase: model.phase,
                        loadingLabel: "Loading statement",
                        failedTitle: "Statement unavailable",
                        onSignIn: environment.onSignIn,
                    ) {
                        Task { await model.load() }
                    }
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle(ConsignmentFormatting.monthTitle(model.month))
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
        .refreshable { await model.load() }
        .bottomActionBar {
            if model.canPay, let statement = model.statement {
                Button("Mark paid · \(ConsignmentFormatting.money(statement.totals.clientTotal))") {
                    paying = true
                }
                .buttonStyle(.listoraPrimary)
                .disabled(model.isSaving)
                .accessibilityIdentifier("statement.markPaid")
            } else if model.payNeedsInternet {
                Text(NeedsInternet.markingPaid)
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("statement.payNeedsInternet")
            }
        }
        .sheet(isPresented: $paying) {
            if let statement = model.statement {
                PayStatementSheet(model: model, statement: statement, payoutMethod: payoutMethod) {
                    paying = false
                    onChanged()
                }
            }
        }
        .sheet(item: $editingPayout) { edited in
            PayoutEditSheet(model: model, payout: edited.payout, onSaved: onChanged)
        }
        .sheet(item: $typingPayout) { target in
            SitePayoutSheet(marketplaceName: target.marketplaceName, current: nil) { cents in
                let refusal = await model.setPayout(saleID: target.saleID, cents: cents)
                if refusal == nil {
                    onChanged()
                }
                return refusal
            }
        }
    }

    @ViewBuilder
    private func details(of statement: ClientStatement) -> some View {
        StatementHeader(statement: statement)
        if let copy = model.savedCopy {
            Banner(
                SavedCopy.title,
                message: copy.message(),
                tone: .neutral,
                systemImage: SavedCopy.systemImage,
                action: .init(SavedCopy.retryTitle) { Task { await model.load() } },
                identifier: "statement.savedCopy",
            )
        }
        if let notice {
            Banner(
                "That didn't go through",
                message: notice,
                tone: .failed,
                onDismiss: { self.notice = nil },
                identifier: "statement.notice",
            )
        }
        if case let .failed(message) = model.phase {
            Banner(
                "Couldn't refresh",
                message: message,
                tone: .failed,
                action: .init("Try again") { Task { await model.load() } },
            )
        }
        if let message = statement.payBlockerMessage {
            Banner(
                blockerTitle(statement.payBlocker),
                message: message,
                tone: statement.payBlocker?.value1 == .estimatedLines ? .actionNeeded : .neutral,
                identifier: "statement.blocker",
            )
        }
        StatementTotalsCard(statement: statement)
        if let payout = statement.payout {
            payoutCard(payout)
        }
        if !statement.lines.isEmpty {
            linesSection(statement)
        }
    }

    private func blockerTitle(_ blocker: Components.Schemas.StatementPayBlocker?) -> String {
        switch blocker?.value1 {
        case .estimatedLines: "Not ready to pay"
        case .noLines: "Nothing sold"
        case .nothingOwed: "Nothing to pay"
        case nil: "Can't be paid yet"
        }
    }

    private func linesSection(_ statement: ClientStatement) -> some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Items", subtitle: "Fees and shipping come off first, then the split.")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                ForEach(Array(statement.lines.enumerated()), id: \.offset) { index, line in
                    if index > 0 {
                        Divider()
                    }
                    lineRow(line, index: index, isOpen: statement.status.isOpen)
                }
            }
            .cardStyle()
        }
    }

    @ViewBuilder
    private func lineRow(_ line: ConsignmentLine, index: Int, isOpen: Bool) -> some View {
        let row = StatementLineRow(line: line, year: model.year, typePayout: typePayout(for: line, isOpen: isOpen))
        if let saleID = line.saleId, let saleScreen = environment.saleScreen {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                row
                NavigationLink("See the sale") {
                    saleScreen(saleID)
                }
                .font(Typography.smallEmphasis)
                .foregroundStyle(Palette.brand)
                .frame(minHeight: Layout.minimumTapTarget)
                .accessibilityIdentifier("statement.line.\(index).sale")
            }
        } else {
            row
        }
    }

    /// Opens the payout entry for the line's sale: only an open statement's line still from
    /// estimated fees takes one, and never a return. A function with its own type, because the
    /// Swift 6.2 compiler cannot type-check this closure inside the row's view builder.
    private func typePayout(for line: ConsignmentLine, isOpen: Bool) -> (@MainActor () -> Void)? {
        guard isOpen, line.isEstimated, !line.isReturn, let saleID = line.saleId else {
            return nil
        }
        return { typingPayout = PayoutTarget(saleID: saleID, marketplaceName: line.marketplace.name) }
    }

    private func payoutCard(_ payout: StatementPayout) -> some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader("Payout")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                AmountRow(
                    label: "Paid \(DayText.short(payout.paidOn))",
                    amount: ConsignmentFormatting.money(payout.amount),
                    weight: .total,
                    note: payout.method?.text,
                    identifier: "statement.payout",
                )
                if let note = payout.note {
                    Text(note)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                // The day and the note can be corrected; never from a saved copy.
                Button("Edit day or note") { editingPayout = EditedPayout(payout: payout) }
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .disabled(model.isSaving || model.savedCopy != nil)
                    .accessibilityIdentifier("statement.payout.edit")
                Button("Undo payout") { undoing = MoneyRemovals.undoPayout }
                    .buttonStyle(.listora(.destructiveText, size: .compact))
                    .disabled(model.isSaving)
                    .accessibilityIdentifier("statement.undo")
                    .removalConfirmation($undoing) { _ in
                        Task {
                            notice = await model.undoPayout()
                            onChanged()
                        }
                    }
            }
            .cardStyle()
        }
    }
}

/// A payout open in the edit sheet.
private struct EditedPayout: Identifiable {
    let payout: StatementPayout

    var id: String {
        payout.paidOn
    }
}

/// The sale an estimated line's payout is typed for.
private struct PayoutTarget: Identifiable {
    let saleID: String
    let marketplaceName: String

    var id: String {
        saleID
    }
}

/// "Client 1 - Jane Roe - JR", the month, and where the statement stands.
struct StatementHeader: View {
    let statement: ClientStatement

    var body: some View {
        let standing = statement.standing
        HStack(alignment: .center, spacing: Spacing.sm) {
            ClientMark(statement.client.markColor, letters: statement.client.codeLetters, size: .large)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(statement.client.heading)
                    .font(Typography.title)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("statement.client")
                StatusBadge(standing.label, tone: standing.tone, showsIcon: false)
                    .accessibilityIdentifier("statement.status")
            }
        }
    }
}

/// The statement's lines added up: what sold, what came off first, what was left, and each side's
/// share of it.
struct StatementTotalsCard: View {
    let statement: ClientStatement

    var body: some View {
        let totals = statement.totals
        VStack(alignment: .leading, spacing: Spacing.sm) {
            AmountRow(
                label: "Sold (\(ConsignmentFormatting.items(totals.lineCount)))",
                amount: ConsignmentFormatting.money(totals.salePrice),
            )
            AmountRow(
                label: "Fees and shipping",
                amount: ConsignmentFormatting.money(cents: -totals.deductions.amountCents),
            )
            AmountRow(label: "Left to share", amount: ConsignmentFormatting.money(totals.net))
            Divider()
            AmountRow(
                label: totals.estimatedCount > 0
                    ? "\(statement.client.label)'s share (estimated)"
                    : "\(statement.client.label)'s share",
                amount: ConsignmentFormatting.money(totals.clientTotal),
                weight: .total,
                amountColor: Palette.brand,
                identifier: "statement.total",
            )
            AmountRow(
                label: "Your share",
                amount: ConsignmentFormatting.money(totals.sellerTotal),
                identifier: "statement.sellerTotal",
            )
            if totals.carriedClientTotal.amountCents != 0 {
                Text("\(ConsignmentFormatting.money(totals.carriedClientTotal)) of their share is carried "
                    + "over from earlier months.")
                    .font(Typography.footnote)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .cardStyle()
    }
}

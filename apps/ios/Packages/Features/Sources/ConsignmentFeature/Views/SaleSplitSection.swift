import Core
import DesignSystem
import SwiftUI

/// The split on a sale's screen: each client's item of the sale with what was left after fees and
/// shipping, the client's share, and the seller's. While the fees are an estimate it says so and
/// takes the payout the site showed; once a line is on a paid statement it shows as it was paid.
/// A sale with no client's item draws nothing and takes no room. For a sale that has one, it
/// holds the split's place while it is read and says so when it could not be, with a way to try
/// again. It sets its own space above itself, so the sale's screen puts none around it.
struct SaleSplitSection: View {
    @State private var model: SaleSplitModel
    /// Changes when the sale does, so the split is read again.
    let revision: AnyHashable
    /// The sale has a client's item, as far as the sale's screen can tell, so a split is on its
    /// way: its place is held while it is read, and a failed read is said.
    let expectsSplit: Bool
    let onChanged: @MainActor () -> Void
    @State private var typingPayout = false

    init(
        model: SaleSplitModel,
        revision: AnyHashable,
        expectsSplit: Bool,
        onChanged: @escaping @MainActor () -> Void,
    ) {
        _model = State(initialValue: model)
        self.revision = revision
        self.expectsSplit = expectsSplit
        self.onChanged = onChanged
    }

    var body: some View {
        // A stack that is there even while it holds nothing: the read hangs on it. On a `Group`
        // around content that was not there yet, the read had no view to start from, so the
        // split never loaded and never showed.
        VStack(alignment: .leading, spacing: 0) {
            content
        }
        .task(id: revision) { await model.load() }
        .sheet(isPresented: $typingPayout) {
            SitePayoutSheet(
                marketplaceName: model.split?.lines.first?.marketplace.name ?? "the site",
                current: model.split?.sitePayout,
                clear: {
                    let refusal = await model.clearPayout()
                    if refusal == nil {
                        onChanged()
                    }
                    return refusal
                },
                save: { cents in
                    let refusal = await model.setPayout(cents: cents)
                    if refusal == nil {
                        onChanged()
                    }
                    return refusal
                },
            )
        }
    }

    @ViewBuilder
    private var content: some View {
        if let split = model.split, !split.lines.isEmpty {
            section(split)
                .padding(.top, Spacing.lg)
        } else if expectsSplit, model.split == nil {
            switch model.phase {
            case let .failed(message):
                Banner(
                    "The split with your client didn't load",
                    message: message,
                    tone: .failed,
                    action: .init("Try again", identifier: "saleSplit.retry") { Task { await model.load() } },
                    identifier: "saleSplit.failed",
                )
                .padding(.top, Spacing.lg)
            case .loading:
                SkeletonRow()
                    .cardStyle()
                    .padding(.top, Spacing.lg)
                    .accessibilityLabel("Loading the split with your client")
            default:
                EmptyView()
            }
        }
    }

    private func section(_ split: SaleSplit) -> some View {
        let site = split.lines.first?.marketplace.name ?? "the site"
        return VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Split with your client",
                subtitle: model.savedCopy?.lastUpdated()
                    ?? "The profit above is the whole sale's. Fees and shipping come off first, "
                    + "then this is each side's share.",
            )
            VStack(alignment: .leading, spacing: Spacing.sm) {
                if split.sitePayoutNeeded {
                    Banner(
                        "Estimated until you type \(site)'s payout",
                        message: "These shares use Listora's estimate of the fees. Type the payout "
                            + "\(site) showed for this order to make them final.",
                        tone: .actionNeeded,
                        // Typing it saves it on Listora, which a saved copy cannot do.
                        action: split.sitePayoutAllowed && model.savedCopy == nil
                            ? .init("Type the payout", identifier: "saleSplit.typePayout") { typingPayout = true }
                            : nil,
                        identifier: "saleSplit.estimated",
                    )
                }
                ForEach(Array(split.lines.enumerated()), id: \.offset) { index, line in
                    if index > 0 {
                        Divider()
                    }
                    SaleSplitLine(line: line, index: index, showsItem: split.lines.count > 1)
                }
                if let payout = split.sitePayout {
                    Divider()
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.sm) {
                        AmountRow(
                            label: split.sitePayoutLabel,
                            amount: ConsignmentFormatting.money(payout),
                            identifier: "saleSplit.sitePayout",
                        )
                        if split.sitePayoutAllowed, model.savedCopy == nil {
                            Button("Change") { typingPayout = true }
                                .font(Typography.smallEmphasis)
                                .foregroundStyle(Palette.brand)
                                .frame(minHeight: Layout.minimumTapTarget)
                                .accessibilityIdentifier("saleSplit.changePayout")
                        }
                    }
                }
            }
            .cardStyle()
        }
    }
}

/// One client's item of the sale: what was left to share, the client's share, and the seller's.
struct SaleSplitLine: View {
    let line: ConsignmentLine
    /// The line's place in the split, which names its rows for UI tests.
    let index: Int
    /// True for a bundle, where each item is named.
    let showsItem: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            if showsItem || line.isReturn {
                Text(line.isReturn ? "Returned: \(line.name)" : line.name)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            AmountRow(
                label: line.isReturn ? "Taken back from what was shared" : "Left after fees and shipping",
                amount: ConsignmentFormatting.money(line.net),
                identifier: "saleSplit.line.\(index).net",
            )
            AmountRow(
                label: "Client's share (\(ConsignmentFormatting.rate(basisPoints: line.clientShareBasisPoints)))",
                amount: ConsignmentFormatting.money(line.clientShare),
                note: line.clientCode,
                identifier: "saleSplit.line.\(index).clientShare",
            )
            AmountRow(
                label: line.isEstimated && line.paidWith == nil ? "Your share (estimated)" : "Your share",
                amount: ConsignmentFormatting.money(line.sellerShare),
                weight: .total,
                amountColor: line.sellerShare.amountCents < 0 ? Palette.danger : Palette.success,
                identifier: "saleSplit.line.\(index).sellerShare",
            )
            if let paid = line.paidWith {
                let month = StatementMonth(paid.month)
                let day = DayText.short(paid.paidOn, year: month?.year)
                StatusBadge(
                    "Paid \(day) with \(month?.name ?? paid.month)'s statement",
                    tone: .success,
                    showsIcon: false,
                )
            }
        }
    }
}

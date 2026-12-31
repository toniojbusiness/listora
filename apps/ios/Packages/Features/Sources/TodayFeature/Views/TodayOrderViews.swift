import APIClient
import DesignSystem
import SwiftUI

/// The sold orders under one heading: a short row each with its buttons, so many are worked
/// through without opening one. Past ``shownAtFirst`` the rest wait behind a button.
struct TodayOrderSection: View {
    let title: String
    let orders: [TodayOrderContent]
    let identifier: String
    let running: TodayModel.RunningStep?
    let open: @MainActor (TodayOrderContent) -> Void
    let take: @MainActor (OrderStep, TodayOrderContent) -> Void
    @State private var showsAll = false

    static let shownAtFirst = 40

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("\(title) (\(orders.count))")
                .accessibilityIdentifier("today.section.\(identifier)")
            TodayOrderList(orders: shown, running: running, open: open, take: take)
            if shown.count < orders.count {
                Button("Show \(orders.count - shown.count) more") { showsAll = true }
                    .buttonStyle(.listoraSecondary)
                    .accessibilityIdentifier("today.section.\(identifier).more")
            }
        }
    }

    private var shown: [TodayOrderContent] {
        showsAll ? orders : Array(orders.prefix(Self.shownAtFirst))
    }
}

/// What shipped within the day, folded away: Sales keeps every order.
struct TodayCompletedSection: View {
    let orders: [TodayOrderContent]
    let running: TodayModel.RunningStep?
    let open: @MainActor (TodayOrderContent) -> Void
    let take: @MainActor (OrderStep, TodayOrderContent) -> Void
    @State private var isOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(alignment: .center, spacing: Spacing.sm) {
                SectionHeader(
                    "Completed (\(orders.count))",
                    subtitle: "Shipped in the last day. Every order stays in Sales.",
                )
                Button(isOpen ? "Hide" : "Show") { isOpen.toggle() }
                    .buttonStyle(.listora(.tertiary, size: .compact))
                    .accessibilityLabel(isOpen ? "Hide completed orders" : "Show completed orders")
                    .accessibilityIdentifier("today.section.completed.toggle")
            }
            if isOpen {
                TodayOrderList(orders: orders, running: running, open: open, take: take)
            }
        }
        .motion(value: isOpen)
    }
}

private struct TodayOrderList: View {
    let orders: [TodayOrderContent]
    let running: TodayModel.RunningStep?
    let open: @MainActor (TodayOrderContent) -> Void
    let take: @MainActor (OrderStep, TodayOrderContent) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            ForEach(orders) { order in
                TodayOrderRow(
                    order: order,
                    running: running?.saleID == order.saleID ? running?.step : nil,
                    open: { open(order) },
                    take: { take($0, order) },
                )
                if order.id != orders.last?.id {
                    Divider()
                }
            }
        }
        .cardStyle(padding: Spacing.md)
    }
}

/// The photo, what it is and where to find it, where it sold, where it stands, and its buttons:
/// stacked at the row's end where there is room, under its words on a narrow screen.
private struct TodayOrderRow: View {
    let order: TodayOrderContent
    let running: OrderStep?
    let open: @MainActor () -> Void
    let take: @MainActor (OrderStep) -> Void
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let isWide = width == .regular && !typeSize.isAccessibilitySize
        let layout = isWide
            ? AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.sm))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.sm))
        layout {
            Button(action: open) { words }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("today.order.\(order.saleID)")
            buttons(isWide ? .vertical : .horizontal)
        }
        .accessibilityElement(children: .contain)
    }

    private var words: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            TodayThumbnail(url: order.thumbnailURL, systemImage: "shippingbox.fill")
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(order.title)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                    .lineLimit(2)
                ForEach(order.findIt, id: \.self) { line in
                    Text(line)
                        .font(Typography.sku)
                        .foregroundStyle(Palette.textPrimary)
                }
                Text(order.sold)
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                FlowLayout(spacing: Spacing.xs, lineSpacing: Spacing.xxs) {
                    StatusBadge(order.status.label, tone: order.status.tone)
                    if let shipBy = order.shipBy {
                        if let tone = shipBy.tone {
                            StatusBadge(shipBy.text, tone: tone)
                        } else {
                            Text(shipBy.text)
                                .font(Typography.subheadline)
                                .foregroundStyle(Palette.textSecondary)
                        }
                    }
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func buttons(_ axis: Axis) -> some View {
        StepButtons(
            order.steps.map { step in
                .init(
                    step,
                    title: step.title,
                    label: step.label(for: order.name),
                    isUndo: step.isUndo,
                    identifier: "today.order.\(order.saleID).\(step.rawValue)",
                )
            },
            axis: axis,
            running: running,
            take: take,
        )
    }
}

/// The listings still for sale after a sale, apart from the orders: what is wrong, and Retry.
struct TodayIssuesSection: View {
    let issues: [TodayIssueContent]
    let retrying: String?
    let act: @MainActor (TodayIssueContent) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader(
                "Marketplace Issues (\(issues.count))",
                subtitle: "These listings are still for sale. You can pack and ship as usual.",
            )
            .accessibilityIdentifier("today.section.issues")
            VStack(alignment: .leading, spacing: Spacing.sm) {
                ForEach(issues) { issue in
                    row(issue)
                    if issue.id != issues.last?.id {
                        Divider()
                    }
                }
            }
            .cardStyle(padding: Spacing.md)
        }
    }

    private func row(_ issue: TodayIssueContent) -> some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            TodayThumbnail(url: issue.thumbnailURL, systemImage: "tag.slash.fill")
            VStack(alignment: .leading, spacing: Spacing.xs) {
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(issue.title)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                    Text(issue.detail)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                    StatusBadge(issue.status.label, tone: issue.status.tone)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("today.issue.\(issue.id)")
                Button { act(issue) } label: {
                    switch issue.action {
                    case .retry: Label("Retry", systemImage: "arrow.clockwise")
                    case .openTask: Text("Open task")
                    case .openItem: Text("Open item")
                    }
                }
                .buttonStyle(.listora(.secondary, size: .compact))
                .loading(retrying == issue.id)
                .disabled(retrying != nil)
                .accessibilityIdentifier("today.issue.\(issue.id).action")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// The item's photo, small; without one, the row's mark.
private struct TodayThumbnail: View {
    let url: URL?
    let systemImage: String

    var body: some View {
        RemoteImage(url: url) {
            Image(systemName: systemImage)
                .font(Typography.title3)
                .foregroundStyle(Palette.textSecondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(width: StampMark.side, height: StampMark.side)
        .background(Palette.surfaceSecondary.color)
        .clipShape(RoundedRectangle(cornerRadius: Radius.small, style: .continuous))
        .accessibilityHidden(true)
    }
}

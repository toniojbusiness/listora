import APIClient
import DesignSystem
import ListoraAPI
import Observation
import SwiftUI

/// The listings Listora ended by itself after a sale (docs/features/auto-delist.md, "The history
/// of removals"), a page at a time, newest first, in the server's words.
@MainActor
@Observable
final class EndedListingsModel {
    enum Phase: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var phase: Phase = .loading
    private(set) var entries: [Components.Schemas.ActivityEntry] = []
    private(set) var isLoadingMore = false
    private var nextCursor: String?
    private let service: any SalesService

    init(service: any SalesService) {
        self.service = service
    }

    var hasMore: Bool {
        nextCursor != nil
    }

    /// The newest page; a failure keeps what is shown.
    func load() async {
        do {
            let page = try await service.endedListings(cursor: nil)
            entries = page.data
            nextCursor = page.nextCursor
            phase = .loaded
        } catch {
            if entries.isEmpty {
                phase = .failed(message: error.message)
            }
        }
    }

    /// The next, older page, once.
    func loadMore() async {
        guard let cursor = nextCursor, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        guard let page = try? await service.endedListings(cursor: cursor) else { return }
        let known = Set(entries.map(\.id))
        entries += page.data.filter { !known.contains($0.id) }
        nextCursor = page.nextCursor
    }
}

struct EndedListingsView: View {
    @State private var model: EndedListingsModel

    init(environment: SalesEnvironment) {
        _model = State(initialValue: EndedListingsModel(service: environment.service))
    }

    var body: some View {
        content
            .background(Palette.background)
            .navigationTitle("Ended after a sale")
            .navigationBarTitleDisplayMode(.inline)
            .task { await model.load() }
            .refreshable { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 4, label: "Loading the ended listings")
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "The list didn't load",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .loaded where model.entries.isEmpty:
            EmptyStateView(
                systemImage: "tag.slash",
                title: "Nothing ended yet",
                message: "When an item sells, Listora ends its listings on your other shops and keeps a line "
                    + "about each here.",
            )
            .accessibilityIdentifier("endedListings.empty")
        case .loaded:
            list
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.sm) {
                ForEach(model.entries, id: \.id) { entry in
                    EndedListingRow(entry: entry)
                }
                if model.hasMore {
                    Button("Show older ones") { Task { await model.loadMore() } }
                        .buttonStyle(.listoraSecondary)
                        .loading(model.isLoadingMore)
                        .accessibilityIdentifier("endedListings.more")
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
    }
}

/// "Ended on Depop", with which item sold where and why this listing was the one to end, and when.
/// Only one the shop, or the seller, confirmed looks done.
private struct EndedListingRow: View {
    let entry: Components.Schemas.ActivityEntry

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.sm) {
            Image(systemName: tone.systemImage)
                .foregroundStyle(tone.color)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(entry.title)
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                if let detail = entry.detail {
                    Text(detail)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                }
                Text(SaleFormatting.timestamp(entry.at))
                    .font(Typography.metadata)
                    .foregroundStyle(Palette.textSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .cardStyle(.flat)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("endedListings.\(entry.id)")
    }

    private var tone: StatusTone {
        switch entry.outcome.value1 {
        case .succeeded: .success
        case .failed: .failed
        case .waiting: .actionNeeded
        case .inProgress: .inProgress
        case .info, nil: .neutral
        }
    }
}

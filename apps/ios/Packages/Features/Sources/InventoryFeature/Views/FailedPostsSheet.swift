import DesignSystem
import ListoraAPI
import SwiftUI

/// What opens when listings fail (docs/features/failed-posts.md): the details of the one that
/// failed, or, when several failed at once, one short list ("2 could not be listed on Depop")
/// whose rows each open their own details. Never one sheet per failure.
struct FailedPostsSheet: View {
    let environment: InventoryEnvironment
    let posts: [FailedPost]
    /// Closes the sheet.
    let onClose: @MainActor () -> Void

    /// One details model per listing, kept while the sheet is open.
    @State private var models: [String: FailedPostDetailsModel]
    @State private var path: [String] = []
    /// The listings sent again from here: no longer on the list.
    @State private var sent: Set<String> = []

    init(environment: InventoryEnvironment, posts: [FailedPost], onClose: @escaping @MainActor () -> Void) {
        self.environment = environment
        self.posts = posts
        self.onClose = onClose
        _models = State(initialValue: Dictionary(
            posts.map { post in
                (
                    post.listingId,
                    FailedPostDetailsModel(listingID: post.listingId, post: post, service: environment.service),
                )
            },
            uniquingKeysWith: { first, _ in first },
        ))
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if posts.count == 1, let post = posts.first {
                    FailedPostDetailsView(environment: environment, model: model(for: post), onClose: onClose)
                } else {
                    list
                }
            }
            .navigationDestination(for: String.self) { listingID in
                if let post = posts.first(where: { $0.listingId == listingID }) {
                    // Sent again, or left for later: back to the others, or closed after the last.
                    FailedPostDetailsView(
                        environment: environment,
                        model: model(for: post),
                        onClose: {
                            path.removeAll()
                            if remaining.isEmpty {
                                onClose()
                            }
                        },
                        onSent: { sent.insert(post.listingId) },
                    )
                }
            }
        }
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.sm) {
                SectionHeader(
                    Self.title(for: remaining),
                    subtitle: "Open each one to check what the shop was given.",
                )
                ForEach(remaining, id: \.listingId) { post in
                    NavigationLink(value: post.listingId) {
                        FailedPostRow(post: post, showsShop: !Self.oneShop(remaining))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("failedPosts.row.\(post.listingId)")
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Not listed")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Not now", action: onClose)
                    .accessibilityIdentifier("failedPosts.notNow")
            }
        }
    }

    /// The failed listings still to check: all but the ones sent again from here.
    private var remaining: [FailedPost] {
        posts.filter { !sent.contains($0.listingId) }
    }

    private func model(for post: FailedPost) -> FailedPostDetailsModel {
        models[post.listingId]
            ?? FailedPostDetailsModel(listingID: post.listingId, post: post, service: environment.service)
    }

    /// Whether every one failed on the same shop.
    static func oneShop(_ posts: [FailedPost]) -> Bool {
        Set(posts.map(\.marketplace.id)).count == 1
    }

    /// "2 could not be listed on Depop", or "3 could not be listed" across several shops.
    static func title(for posts: [FailedPost]) -> String {
        guard oneShop(posts), let shop = posts.first?.shopName else {
            return "\(posts.count) could not be listed"
        }
        return "\(posts.count) could not be listed on \(shop)"
    }
}

/// One failed listing in the short list: its item, and the failure's sentence.
struct FailedPostRow: View {
    let post: FailedPost
    let showsShop: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            HStack(alignment: .center, spacing: Spacing.xs) {
                FailedPostItemHeader(post: post)
                Image(systemName: "chevron.right")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .accessibilityHidden(true)
            }
            Text(showsShop ? "\(post.shopName): \(post.message)" : post.message)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
                .lineLimit(3)
                .multilineTextAlignment(.leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle(.tinted(.failed))
        .contentShape(Rectangle())
    }
}

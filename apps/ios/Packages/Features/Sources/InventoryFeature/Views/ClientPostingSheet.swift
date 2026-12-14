import Core
import DesignSystem
import SwiftUI

/// "Post all of Client 1's ready items to...": the seller picks one marketplace, seeing how many
/// of the client's items would go up there, and List all's own sheet takes over from there,
/// showing each item's outcome (``ClientPostingModel``).
struct ClientPostingSheet: View {
    @Bindable var model: ClientPostingModel
    let onDone: () -> Void

    var body: some View {
        if let bulk = model.bulk {
            BulkActionSheet(model: bulk, kind: .list, onDone: onDone)
        } else {
            NavigationStack {
                content
                    .background(Palette.background)
                    .navigationTitle("Post \(model.client.label)'s items")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Cancel", action: onDone)
                                .accessibilityIdentifier("clientPosting.close")
                        }
                    }
            }
            .task { await model.load() }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            SkeletonList(count: 4, label: "Loading \(model.client.label)'s items")
        case let .failed(message):
            EmptyStateView(
                systemImage: "exclamationmark.triangle",
                tone: .failed,
                title: "Couldn't read \(model.client.label)'s items",
                message: message,
                action: .init("Try again", systemImage: "arrow.clockwise") { Task { await model.load() } },
            )
        case .choosing where model.items.isEmpty:
            EmptyStateView(
                systemImage: "tag",
                title: "Nothing ready to post",
                message: "\(model.client.label) has no reviewed item for sale. Review their drafts first; "
                    + "an item that sold or was put away is never posted.",
            )
            .accessibilityIdentifier("clientPosting.empty")
        case .choosing:
            choices
        }
    }

    private var choices: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.md) {
                SectionHeader(
                    "Where to post",
                    subtitle: "Pick one marketplace. Every item of \(model.client.label) that is ready and not there "
                        + "yet goes up, one after another, each with its own title, description, and price. "
                        + "No other client's items are touched.",
                )
                ForEach(model.sites) { site in
                    ClientPostingSiteRow(site: site, isChosen: model.chosen == site.id) {
                        Motion.perform { model.choose(site.id) }
                    }
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth)
            .frame(maxWidth: .infinity)
        }
        .bottomActionBar {
            Button(startTitle, systemImage: "tag.fill") {
                Task { await model.start() }
            }
            .buttonStyle(.listoraPrimary)
            .loading(model.isStarting)
            .disabled(model.chosenSite == nil || model.isStarting)
            .accessibilityIdentifier("clientPosting.start")
        }
    }

    private var startTitle: String {
        guard let site = model.chosenSite else { return "Choose where to post" }
        return "Post \(Self.items(site.toPost)) to \(site.name)"
    }

    static func items(_ count: Int) -> String {
        count == 1 ? "1 item" : "\(count) items"
    }
}

/// One marketplace of the choice: its name, how many items would go up, and how Listora lists
/// there or why it can't. A radio row: picking one unpicks the other. A marketplace that can't
/// be picked keeps its reason in full contrast, since the reason is what the seller acts on.
struct ClientPostingSiteRow: View {
    let site: ClientPostingModel.Site
    let isChosen: Bool
    let choose: @MainActor () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.xs))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.sm))
        Button(action: choose) {
            layout {
                IconTile(monogram: String(site.name.prefix(1)), tone: site.canPost ? nil : .neutral)
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(site.name)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                    if let count = Self.count(of: site) {
                        Text(count)
                            .font(Typography.emphasis)
                            .foregroundStyle(site.canPost ? Palette.brand : Palette.textSecondary)
                    }
                    Text(site.detail)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if site.canPost {
                    Image(systemName: isChosen ? "largecircle.fill.circle" : "circle")
                        .font(Typography.title3)
                        .foregroundStyle(isChosen ? Palette.brand : Palette.textSecondary)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(SiteRowButtonStyle())
        .cardStyle(.flat)
        .overlay {
            if isChosen {
                RoundedRectangle(cornerRadius: Radius.large, style: .continuous)
                    .strokeBorder(Palette.brand.color, lineWidth: 2)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ItemName.line(site.name, Self.count(of: site), site.detail))
        .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("clientPosting.site.\(site.id)")
        // After the row is made one element, so VoiceOver reads a marketplace Listora can't post
        // on as dimmed: set on the button inside, the element over it still read as enabled.
        .disabled(!site.canPost)
        .sensoryFeedback(.selection, trigger: isChosen) { _, chosen in chosen }
    }

    /// "12 to post", "5 to post, 7 already there", or "All 12 are there already"; nothing for a
    /// marketplace Listora can't post on, whose reason says why.
    static func count(of site: ClientPostingModel.Site) -> String? {
        guard site.isAvailable else { return nil }
        if site.toPost == 0 {
            return site.alreadyThere == 1 ? "The 1 item is there already" : "All \(site.alreadyThere) are there already"
        }
        let toPost = "\(site.toPost) to post"
        return site.alreadyThere == 0 ? toPost : "\(toPost), \(site.alreadyThere) already there"
    }
}

/// A row that dims while pressed and not while it can't be picked: its words stay readable.
private struct SiteRowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.6 : 1)
    }
}

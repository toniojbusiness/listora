import Core
import DesignSystem
import SwiftUI

extension ListingClient {
    /// The client's color in the design system; a name this build does not know falls back to
    /// the one suggested for the client's number.
    var color: ClientColor {
        ClientColor.named(colorName, clientNumber: number)
    }
}

/// An owner's round mark: the client's letters on their color, or the neutral mark of the
/// seller's own items.
struct OwnerMark: View {
    let owner: ListingOwner?

    var body: some View {
        if let client = owner?.client {
            ClientMark(client.color, letters: client.codeLetters, size: .row)
        } else {
            ClientMark(nil, systemImage: owner == nil ? "questionmark" : "person.fill", size: .row)
        }
    }
}

/// Whose a draft or a batch is, as bright tags on its row: the client's label and the item's code
/// in the client's color, "Code on the way" until the server has given one, and nothing for the
/// seller's own item unless `showsOwn` (an account with clients, where the difference matters).
struct OwnerTags: View {
    let owner: ListingOwner?
    /// The item's client code, once the server gave it one.
    var code: String?
    /// Whether an item is meant: a batch shows only whose it is.
    var showsCode = true
    var showsOwn = false

    var body: some View {
        if let client = owner?.client {
            BrightTag(client.label, style: .client(client.color))
            if showsCode {
                if let code {
                    BrightTag(code, style: .client(client.color))
                        .accessibilityIdentifier("draft.code")
                } else {
                    BrightTag(Self.codeOnTheWay, systemImage: "clock", style: .plain)
                        .accessibilityIdentifier("draft.codeOnTheWay")
                }
            }
        } else if owner != nil, showsOwn {
            BrightTag("My own", style: .plain)
        }
    }

    /// Whether the tags show anything for `owner`.
    static func shows(_ owner: ListingOwner?, showsOwn: Bool) -> Bool {
        owner?.client != nil || (owner != nil && showsOwn)
    }

    /// What a client's item shows until the server has given it a code: only the server gives out
    /// codes, so a new item added with no internet gets its code once the iPhone is back online.
    static let codeOnTheWay = "Code on the way"
}

/// Whose items are being added, in one line with the owner's mark: "Listing for", who, and the
/// pickup. `owner` nil asks for the choice.
struct OwnerSummary: View {
    let owner: ListingOwner?
    var eyebrow = "Listing for"

    var body: some View {
        HStack(spacing: Spacing.sm) {
            OwnerMark(owner: owner)
            VStack(alignment: .leading, spacing: 2) {
                Text(eyebrow)
                    .font(Typography.eyebrow)
                    .foregroundStyle(Palette.textSecondary)
                Text(owner?.title ?? "Choose who these are for")
                    .font(Typography.headline)
                    .foregroundStyle(Palette.textPrimary)
                Text(owner?.detail() ?? "A client, or your own")
                    .font(Typography.subheadline)
                    .foregroundStyle(Palette.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

/// "Listing for" above Add Item's actions: the choice that every new item and batch takes, and
/// the way to switch. Hidden for an account with no clients.
struct ListingForBar: View {
    let model: ListingForModel
    @State private var isChoosing = false

    var body: some View {
        if model.isShown {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                Button {
                    isChoosing = true
                } label: {
                    HStack(spacing: Spacing.sm) {
                        OwnerSummary(owner: model.choice)
                        Image(systemName: "chevron.up.chevron.down")
                            .font(Typography.label)
                            .foregroundStyle(Palette.textSecondary)
                            .accessibilityHidden(true)
                    }
                    .padding(Spacing.sm)
                    .frame(minHeight: Layout.minimumTapTarget)
                    .background(
                        model.needsChoice ? StatusTone.actionNeeded.softColor : Palette.surfaceSecondary,
                        in: RoundedRectangle(cornerRadius: Radius.medium, style: .continuous),
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                // Its words keep their height when the line under it wraps.
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHint("Changes whose the items you add are")
                .accessibilityIdentifier("addItem.listingFor")
                if let newer = model.newerPickup {
                    Label(Self.hint(for: newer, of: model.owner), systemImage: "clock.badge.exclamationmark")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.warning)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("addItem.listingFor.newerPickup")
                }
            }
            .sheet(isPresented: $isChoosing) {
                ListingForPicker(model: model, current: model.choice) { model.choose($0) }
            }
        }
    }
}

extension ListingForBar {
    /// What the bar says of a pickup the chosen client has that the choice does not: a newer one
    /// than the pickup chosen, or any when none is chosen.
    nonisolated static func hint(for pickup: ListingPickup, of owner: ListingOwner, now: Date = Date()) -> String {
        let day = pickup.title(now: now).lowercasedFirst
        return owner.pickup == nil
            ? "\(owner.title) has a pickup these could go in: \(day). Tap to choose it."
            : "\(owner.title) has a newer pickup: \(day). Tap to switch."
    }
}

/// Whose a draft or a whole batch is, on its own screen: the owner, the item's code or "Code on
/// the way", and Change while that can still be said on this iPhone.
struct OwnerCard: View {
    let owner: ListingOwner
    /// The item's client code; nil for a batch, or an item without one yet.
    var code: String?
    var showsCode = true
    /// Opens the choice; nil once the item is in Listora, where it is moved on its client's page.
    var onChange: (@MainActor () -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(alignment: .center, spacing: Spacing.sm) {
                OwnerSummary(owner: owner)
                    .accessibilityIdentifier("listingFor.owner")
                if let onChange {
                    Button("Change", action: onChange)
                        .buttonStyle(.listora(.secondary, size: .compact))
                        .accessibilityIdentifier("listingFor.change")
                }
            }
            if owner.client != nil, showsCode {
                FlowLayout {
                    OwnerTags(owner: owner, code: code)
                }
                if code == nil {
                    Text("Listora gives the code once this item reaches it, so codes never skip or clash.")
                        .font(Typography.footnote)
                        .foregroundStyle(Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .cardStyle(.flat)
    }
}

extension String {
    /// The string with its first letter in lower case, for the middle of a sentence.
    var lowercasedFirst: String {
        prefix(1).lowercased() + dropFirst()
    }
}

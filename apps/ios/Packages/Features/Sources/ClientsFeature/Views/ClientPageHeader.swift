import Core
import DesignSystem
import SwiftUI

/// The head of a scope's page: the client's mark in their color and the heading, where the
/// client's name shows ("Client 1 - Jane Roe - JR"), with a line under it.
struct ClientPageHeader: View {
    let scope: ClientScope
    var subtitle: String?

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.sm) {
            mark
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(scope.heading)
                    .font(Typography.largeTitle)
                    .foregroundStyle(Palette.textPrimary)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("clientPage.heading")
                if let subtitle {
                    Text(subtitle)
                        .font(Typography.subheadline)
                        .foregroundStyle(Palette.textSecondary)
                        .accessibilityIdentifier("clientPage.subtitle")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var mark: some View {
        switch scope {
        case let .client(client):
            ClientMark(client.color, letters: client.codeLetters, size: .large)
        case .everyone:
            ClientMark(nil, systemImage: "person.2", size: .large)
        case .own:
            ClientMark(nil, systemImage: "person", size: .large)
        case .unsorted:
            ClientMark(nil, systemImage: "tray", size: .large)
        }
    }
}

/// What the seller keeps about a client, on the client's page: when they want updates, how they
/// are paid, and how to reach them, with Edit and the way to their codes.
struct ClientDetailsCard: View {
    let client: Client
    let onEdit: @MainActor () -> Void
    let onCheckCodes: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            VStack(alignment: .leading, spacing: Spacing.xs) {
                line("Updates", client.updateCadence.title, systemImage: "paperplane")
                line("Paid by", client.payout?.summary ?? "Not set", systemImage: "banknote")
                if let phone = client.phone {
                    line("Phone", phone, systemImage: "phone")
                }
                if let email = client.email {
                    line("Email", email, systemImage: "envelope")
                }
                line("Next code", client.nextCode, systemImage: "number")
                // The server's own sentences: which codes in use were passed over, and the day
                // this client's sales count from.
                if let note = client.nextCodeNote {
                    footnote(note, identifier: "clientPage.nextCodeNote")
                }
                if let note = client.salesNote {
                    footnote(note, identifier: "clientPage.salesNote")
                }
            }
            AdaptiveStack {
                Button("Edit client", action: onEdit)
                    .buttonStyle(.listora(.secondary, size: .compact))
                    .accessibilityIdentifier("clientPage.edit")
                Button("Check codes", action: onCheckCodes)
                    .buttonStyle(.listora(.tertiary, size: .compact))
                    .accessibilityIdentifier("clientPage.codes")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle(.flat)
    }

    private func footnote(_ text: String, identifier: String) -> some View {
        Text(text)
            .font(Typography.footnote)
            .foregroundStyle(Palette.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
    }

    private func line(_ label: String, _ value: String, systemImage: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
            Image(systemName: systemImage)
                .font(Typography.footnote)
                .foregroundStyle(Palette.textSecondary)
                .frame(width: 20)
                .accessibilityHidden(true)
            Text(label)
                .font(Typography.subheadline)
                .foregroundStyle(Palette.textSecondary)
            Text(value)
                .font(Typography.emphasis)
                .foregroundStyle(Palette.textPrimary)
                .textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }
}

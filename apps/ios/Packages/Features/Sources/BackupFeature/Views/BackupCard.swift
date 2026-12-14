import DesignSystem
import SwiftUI

/// One of the two backups of "Back up now": what it holds, what it is doing, and its button.
/// Made, it offers the share sheet, where Mail and "Save to Files" are.
struct BackupCard: View {
    let kind: BackupKind
    let phase: BackupModel.Phase
    let make: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            HStack(alignment: .top, spacing: Spacing.sm) {
                IconTile(systemImage: kind == .small ? "envelope" : "lock.doc")
                VStack(alignment: .leading, spacing: Spacing.xxs) {
                    Text(title)
                        .font(Typography.headline)
                        .foregroundStyle(Palette.textPrimary)
                    Text(detail)
                        .font(Typography.footnote)
                        .foregroundStyle(isFailed ? Palette.danger : Palette.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("backup.\(kind.rawValue).detail")
                }
            }
            action
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardStyle(.flat, padding: Spacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("backup.\(kind.rawValue)")
    }

    private var title: String {
        switch kind {
        case .small: "Records to email"
        case .full: "Full backup, locked"
        }
    }

    private var isFailed: Bool {
        if case .failed = phase {
            return true
        }
        return false
    }

    private var detail: String {
        switch phase {
        case .idle:
            switch kind {
            case .small:
                "Your items and money figures, with clients by number and code only. "
                    + "No names, phone numbers, or emails, so it's safe to email."
            case .full:
                "Everything: your clients' details and the photos of the items you still have, "
                    + "in a zip locked with a password you choose."
            }
        case let .working(progress):
            Self.progressText(progress)
        case let .ready(built):
            Self.readyText(built)
        case let .failed(message):
            message
        }
    }

    static func progressText(_ progress: BackupProgress) -> String {
        switch progress {
        case .reading: "Reading your records…"
        case let .photos(done, total): "Getting your photos: \(done) of \(total)"
        case .writing: "Writing the backup…"
        }
    }

    static func readyText(_ built: BuiltBackup) -> String {
        var text = "\(built.url.lastPathComponent), \(BackupFormat.size(built.byteCount))"
        if built.kind == .full {
            text += built.photoCount == 1 ? ", 1 photo" : ", \(built.photoCount) photos"
            text += ". Kept on this device."
        }
        if built.photosLeftOut > 0 {
            text += built.photosLeftOut == 1
                ? " 1 photo was deleted meanwhile and is not in it."
                : " \(built.photosLeftOut) photos were deleted meanwhile and are not in it."
        }
        return text
    }

    @ViewBuilder
    private var action: some View {
        switch phase {
        case .idle, .failed:
            Button(isFailed ? "Try again" : "Make it", action: make)
                .buttonStyle(.listora(.secondary, size: .compact))
                .accessibilityIdentifier("backup.\(kind.rawValue).make")
        case let .working(progress):
            if case let .photos(done, total) = progress, total > 0 {
                ProgressView(value: Double(done), total: Double(total))
                    .tint(Palette.brand.color)
                    .accessibilityHidden(true)
            } else {
                BrandSpinner()
                    .accessibilityLabel("Making the backup")
            }
        case let .ready(built):
            HStack(spacing: Spacing.sm) {
                ShareLink(item: built.url) {
                    Label(kind == .small ? "Email or share" : "Save or share", systemImage: "square.and.arrow.up")
                }
                .buttonStyle(.listora(.primary, size: .compact))
                .accessibilityIdentifier("backup.\(kind.rawValue).share")
                Button("Make again", action: make)
                    .buttonStyle(.listora(.tertiary, size: .compact))
                    .accessibilityIdentifier("backup.\(kind.rawValue).again")
            }
        }
    }
}

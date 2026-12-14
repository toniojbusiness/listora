import DesignSystem
import SwiftUI

/// Settings > Business > Backup (docs/features/backups.md): "Back up now" for the small backup
/// to email and the full one to lock and save, the weekly full backup, and the full backups kept
/// on this device. The kept copies show with no connection: they are what the seller reaches for
/// when Listora cannot be reached.
struct BackupScreen: View {
    let environment: BackupEnvironment
    @State private var passwordPurpose: BackupPasswordSheet.Purpose?
    @State private var copyToDelete: BackupCopy?
    @State private var confirmsWeeklyOff = false

    private var model: BackupModel {
        environment.model
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.lg) {
                if model.isSignedIn {
                    backUpNow
                    weekly
                    kept
                    footnote
                } else {
                    Banner(
                        "Sign in to back up",
                        message: "A backup is made from your Listora account.",
                        tone: .actionNeeded,
                        action: Banner.Action("Sign in", handler: environment.onSignIn),
                        identifier: "backup.signedOut",
                    )
                }
            }
            .padding(Spacing.md)
            .frame(maxWidth: Layout.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Palette.background)
        .navigationTitle("Backup")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            model.load()
        }
        .sheet(item: $passwordPurpose) { purpose in
            BackupPasswordSheet(purpose: purpose, model: model)
        }
        .confirmationDialog(
            "Delete this backup?",
            isPresented: Binding(get: { copyToDelete != nil }, set: {
                if !$0 {
                    copyToDelete = nil
                }
            }),
            titleVisibility: .visible,
            presenting: copyToDelete,
        ) { copy in
            Button("Delete backup", role: .destructive) {
                model.delete(copy)
            }
            Button("Keep", role: .cancel) {}
        } message: { copy in
            Text("\(copy.fileName) will be deleted from this device. Copies you saved elsewhere stay.")
        }
    }

    // MARK: Back up now

    private var backUpNow: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("Back up now", subtitle: "Two files, each for its own job.")
            BackupCard(
                kind: .small,
                phase: model.small,
                make: { Task { await model.makeSmall() } },
            )
            BackupCard(
                kind: .full,
                phase: model.full,
                make: { passwordPurpose = .backUpNow },
            )
            LostPasswordWarning()
        }
    }

    // MARK: Every week

    private var weekly: some View {
        VStack(alignment: .leading, spacing: Spacing.sm) {
            SectionHeader("Every week", subtitle: "A fresh full backup, made when you open Listora.")
            if let failure = model.weeklyFailure {
                Banner(
                    "This week's backup wasn't made",
                    message: failure,
                    tone: .failed,
                    action: model.weeklyIsOn
                        ? Banner.Action("Try again") { Task { await model.runWeeklyIfDue() } }
                        : nil,
                    identifier: "backup.weekly.failure",
                )
            }
            VStack(alignment: .leading, spacing: Spacing.sm) {
                HStack(alignment: .top, spacing: Spacing.sm) {
                    IconTile(systemImage: "calendar.badge.clock", tone: model.weeklyIsOn ? .success : .neutral)
                    VStack(alignment: .leading, spacing: Spacing.xxs) {
                        Text(model.weeklyIsOn ? "Weekly backup is on" : "Weekly backup is off")
                            .font(Typography.headline)
                            .foregroundStyle(Palette.textPrimary)
                        Text(weeklyDetail)
                            .font(Typography.footnote)
                            .foregroundStyle(Palette.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("backup.weekly.status")
                if model.weeklyIsOn {
                    HStack(spacing: Spacing.sm) {
                        Button("Change password") { passwordPurpose = .weekly }
                            .buttonStyle(.listora(.secondary, size: .compact))
                            .accessibilityIdentifier("backup.weekly.change")
                        Button("Turn off") { confirmsWeeklyOff = true }
                            .buttonStyle(.listora(.destructiveText, size: .compact))
                            .accessibilityIdentifier("backup.weekly.off")
                    }
                } else {
                    Button("Turn on") { passwordPurpose = .weekly }
                        .buttonStyle(.listora(.secondary, size: .compact))
                        .accessibilityIdentifier("backup.weekly.on")
                }
            }
            .cardStyle(.flat, padding: Spacing.md)
            .confirmationDialog(
                "Turn off the weekly backup?",
                isPresented: $confirmsWeeklyOff,
                titleVisibility: .visible,
            ) {
                Button("Turn off", role: .destructive) {
                    model.turnOffWeekly()
                }
                Button("Keep it on", role: .cancel) {}
            } message: {
                Text("The saved password is removed from this device. The backups already made stay.")
            }
        }
    }

    private var weeklyDetail: String {
        model.weeklyIsOn
            ? "Each week a full backup is made and locked with the password saved on this device. "
            + "The newest \(WeeklyBackup.kept) are kept here."
            : "Turn it on with a password, and Listora makes a locked full backup each week "
            + "and keeps the newest \(WeeklyBackup.kept) on this device."
    }

    // MARK: Kept on this device

    private var kept: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(
                "Kept on this device",
                subtitle: "Full backups, newest first. They open here even with no connection.",
            )
            if model.copies.isEmpty {
                Text("No full backup yet.")
                    .font(Typography.callout)
                    .foregroundStyle(Palette.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .cardStyle(.flat, padding: Spacing.md)
                    .accessibilityIdentifier("backup.kept.empty")
            } else {
                ForEach(model.copies) { copy in
                    BackupCopyRow(copy: copy) {
                        copyToDelete = copy
                    }
                }
            }
        }
    }

    private var footnote: some View {
        Text(
            "A backup is a copy to read when you can't reach Listora: its sheets open in Numbers, Excel, "
                + "or Google Sheets. It can't be loaded back into the app. To open the locked one on a computer, "
                + "use a free unzip app such as Keka or 7-Zip.",
        )
        .font(Typography.footnote)
        .foregroundStyle(Palette.textSecondary)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("backup.footnote")
    }
}

/// The plain fact every password screen repeats: nobody can recover it.
struct LostPasswordWarning: View {
    var body: some View {
        Banner(
            "A lost password means a lost backup",
            message: "Listora never sees the password and can't recover it. "
                + "Without it the full backup can't be opened. Write it down somewhere safe.",
            tone: .actionNeeded,
            identifier: "backup.passwordWarning",
        )
    }
}

/// One full backup kept on this device: its day and size, with Share and Delete.
private struct BackupCopyRow: View {
    let copy: BackupCopy
    let onDelete: @MainActor () -> Void

    private var size: String {
        BackupFormat.size(copy.byteCount)
    }

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.sm) {
            VStack(alignment: .leading, spacing: Spacing.xxs) {
                Text(copy.fileName)
                    .font(Typography.emphasis)
                    .foregroundStyle(Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                Text("\(copy.madeAt.formatted(date: .abbreviated, time: .shortened)) · \(size)")
                    .font(Typography.metadata)
                    .foregroundStyle(Palette.textSecondary)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: Spacing.sm)
            ShareLink(item: copy.url) {
                Label("Save or share", systemImage: "square.and.arrow.up")
                    .labelStyle(.iconOnly)
            }
            .buttonStyle(.listora(.secondary, size: .compact))
            .accessibilityLabel("Save or share \(copy.fileName)")
            Button(action: onDelete) {
                Label("Delete", systemImage: "trash")
                    .labelStyle(.iconOnly)
            }
            .buttonStyle(.listora(.destructiveText, size: .compact))
            .accessibilityLabel("Delete \(copy.fileName)")
        }
        .cardStyle(.ruled, padding: Spacing.sm)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("backup.kept.\(copy.fileName)")
    }
}

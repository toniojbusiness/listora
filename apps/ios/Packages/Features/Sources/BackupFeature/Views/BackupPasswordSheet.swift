import DesignSystem
import SwiftUI

/// Choosing the password that locks a full backup: typed twice, with the plain warning that a
/// lost password means a lost backup, and whether to keep it on this device for the weekly one.
struct BackupPasswordSheet: View {
    /// Why the password is asked for.
    enum Purpose: String, Identifiable {
        /// "Back up now": make the full backup with it.
        case backUpNow
        /// Turn the weekly backup on, or change its password.
        case weekly

        var id: Self {
            self
        }
    }

    let purpose: Purpose
    let model: BackupModel
    @State private var form = BackupPasswordForm()
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.lg) {
                    LostPasswordWarning()
                    if let failure {
                        Banner(
                            "Couldn't save the password",
                            message: failure,
                            tone: .failed,
                            identifier: "backup.password.failure",
                        )
                    }
                    fields
                    if purpose == .backUpNow {
                        Toggle(isOn: $form.keepsPassword) {
                            VStack(alignment: .leading, spacing: Spacing.xxs) {
                                Text("Also back up every week")
                                    .font(Typography.emphasis)
                                    .foregroundStyle(Palette.textPrimary)
                                Text("Keeps this password on this device to lock a fresh full backup each week.")
                                    .font(Typography.footnote)
                                    .foregroundStyle(Palette.textSecondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .tint(Palette.brand.color)
                        .accessibilityIdentifier("backup.password.weekly")
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.background)
            .navigationTitle(purpose == .backUpNow ? "Lock the backup" : "Weekly backup password")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("backup.password.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(purpose == .backUpNow ? "Back up" : "Save", action: submit)
                        .disabled(!form.canSubmit)
                        .accessibilityIdentifier("backup.password.submit")
                }
            }
        }
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: Spacing.md) {
            ListoraTextField(
                "Password",
                hint: "At least \(BackupPassword.minimumLength) characters. It's yours to choose.",
                error: form.passwordProblem,
            ) {
                SecureField("Password", text: $form.password)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("backup.password.field")
            }
            ListoraTextField("Password again", error: form.againProblem) {
                SecureField("Password again", text: $form.again)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityIdentifier("backup.password.again")
            }
        }
    }

    private func submit() {
        guard form.canSubmit else { return }
        let password = form.password
        switch purpose {
        case .backUpNow:
            // The backup is made behind the sheet; the screen shows its progress.
            let keeps = form.keepsPassword
            Task { await model.makeFull(password: password, keepsPassword: keeps) }
            dismiss()
        case .weekly:
            if model.turnOnWeekly(password: password) {
                // This week's backup, if one is due, is made behind the sheet.
                Task { await model.runWeeklyIfDue() }
                dismiss()
            } else {
                failure = "This device couldn't keep the password. Try again."
            }
        }
    }
}

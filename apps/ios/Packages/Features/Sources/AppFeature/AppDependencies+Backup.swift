import BackupFeature

extension AppDependencies {
    /// Backup: the Backup screen of Settings > Business (`business.screens.register(.backup, ...)`).
    ///
    /// Nothing is wired until the Backup screen is built.
    static func installBackup(into _: inout BusinessFeatures, _: BusinessContext) {}
}

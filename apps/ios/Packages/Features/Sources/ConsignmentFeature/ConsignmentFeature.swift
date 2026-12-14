/// Consignment money: each client sale's split, the monthly statement per client with "mark as
/// paid", payday, the supplies log, and the seller's take-home. It draws the `money` section of a
/// client's page (`ClientPageSections` in Core). The app wires it in
/// `AppDependencies+Consignment.swift`.
///
/// The target is registered ahead of its screens, so the piece that builds them adds files here
/// and edits no shared list.
public enum ConsignmentFeature {}

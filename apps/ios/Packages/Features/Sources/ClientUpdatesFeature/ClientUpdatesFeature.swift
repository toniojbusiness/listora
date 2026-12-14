/// Client updates: the message written for each client, which the seller reads, edits, and sends
/// from their own number or address; Listora never sends it. It draws the `updates` section of a
/// client's page (`ClientPageSections` in Core). The app wires it in
/// `AppDependencies+ClientUpdates.swift`.
///
/// The target is registered ahead of its screens, so the piece that builds them adds files here
/// and edits no shared list.
public enum ClientUpdatesFeature {}

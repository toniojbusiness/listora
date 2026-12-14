/// Pickups: "New pickup" on a client, the "finish listing by" and "goes back on" dates, every
/// item's days left, and the client's Give back list. It draws the `pickups` section of a client's
/// page (`ClientPageSections` in Core). The app wires it in `AppDependencies+Pickups.swift`.
///
/// The target is registered ahead of its screens, so the piece that builds them adds files here
/// and edits no shared list.
public enum PickupsFeature {}

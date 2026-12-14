/// Clients (docs/features/clients.md): the people the seller sells for, each with a number that is
/// theirs for good, code letters, and a color; the side list of them on a wide window; and each
/// client's page, put together from the sections other features register (`ClientPageSections` in
/// Core). The app wires it in `AppDependencies+Clients.swift`.
///
/// The target is registered ahead of its screens, so the piece that builds them adds files here
/// and edits no shared list.
public enum ClientsFeature {}

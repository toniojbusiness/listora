/// Pickups (docs/features/pickups.md): "New pickup" on a client, each pickup's "finish listing
/// by" and "goes back on" days, every item's days left, the heads-up from day 75, and the
/// client's Give back list, where "Returned" records the day an item went back and takes its
/// listings down. It draws the `pickups` section of a client's page (`ClientPageSections` in
/// Core), the Pickups screen of Settings > Business, and the screen Today's pickup cards open.
/// The app wires it in `AppDependencies+Pickups.swift`.
///
/// The clock is the server's: this feature shows the dates, the days left, and the words it is
/// sent, and never counts a day itself.
public enum PickupsFeature {}
